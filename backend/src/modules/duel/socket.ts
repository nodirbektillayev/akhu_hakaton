import type { Socket } from "socket.io";
import { z } from "zod";
import { HttpError, badRequest } from "../../lib/errors.ts";
import { rateLimited, sharedLimiter } from "../../lib/rate-limit.ts";
import type { AuthUser } from "../../middleware/auth.ts";
import type { SocketExtension } from "../realtime/extensions.ts";
import { disposeDuelEngine, getDuelEngine } from "./service.ts";

/*
 * Socket.IO contract (all client events take an ack: { ok: true, ... } | { ok: false, error }):
 *   duel:hello    {}                                  -> snapshot (queue, challenges, match to resume)
 *   duel:queue    { topicId }                         -> { status: "waiting" | "matched" | "cancelled" }
 *   duel:cancel   {}                                  -> leave the queue / withdraw own challenge
 *   duel:challenge{ topicId, userId }                 -> { status: "sent", challengeId, expiresInMs }
 *   duel:respond  { challengeId, accept }             -> { status: "accepted" | "declined" }
 *   duel:answer   { matchId, round, choice }          -> { accepted: true } (never says if it was right)
 *   duel:forfeit  { matchId }
 * Server events (room user:<id>): duel:matched, duel:question, duel:answered, duel:round_result,
 *   duel:finished, duel:opponent_status, duel:bot_offer, duel:queue_expired, duel:invite,
 *   duel:challenge_update.
 * A socket counts as "on the duel screen" from its first duel event until it disconnects;
 * when a user has none left, they leave the queue and (mid-match) the forfeit grace starts.
 */

const topicRef = z.object({ topicId: z.number().int().positive() });
const challengeSchema = z.object({ topicId: z.number().int().positive(), userId: z.number().int().positive() });
const respondSchema = z.object({ challengeId: z.string().min(1).max(64), accept: z.boolean() });
const answerSchema = z.object({
  matchId: z.string().min(1).max(64),
  round: z.number().int().min(0).max(50),
  choice: z.number().int().min(0).max(3),
});
const matchRef = z.object({ matchId: z.string().min(1).max(64) });

type Ack = (response: Record<string, unknown>) => void;
type Result = Record<string, unknown> | void;

function errorPayload(err: unknown) {
  if (err instanceof HttpError) {
    return { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) };
  }
  console.error("[duel]", err);
  return { code: "INTERNAL", message: "Serverda xatolik" };
}

function parsePayload<S extends z.ZodType>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data ?? {});
  if (!result.success) {
    throw badRequest(
      "Noto'g'ri ma'lumot",
      result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    );
  }
  return result.data;
}

/** Handler that never throws (sync or async); the ack is the last function argument. */
function on(socket: Socket, event: string, handler: (payload: unknown) => Result | Promise<Result>): void {
  socket.on(event, (...args: unknown[]) => {
    const last = args[args.length - 1];
    const ack = typeof last === "function" ? (last as Ack) : undefined;
    const payload = typeof args[0] === "function" ? undefined : args[0];
    const reply = (response: Record<string, unknown>) => {
      if (!ack) return;
      try {
        ack(response);
      } catch {
        // ignore broken ack callbacks
      }
    };
    let out: Result | Promise<Result>;
    try {
      out = handler(payload);
    } catch (err) {
      reply({ ok: false, error: errorPayload(err) });
      return;
    }
    Promise.resolve(out).then(
      (value) => reply({ ok: true, ...(value ?? {}) }),
      (err: unknown) => reply({ ok: false, error: errorPayload(err) }),
    );
  });
}

export const duelSocket: SocketExtension = {
  name: "duel",

  attach(io, ctx) {
    const engine = getDuelEngine(ctx);
    engine.setTransport({ emit: (userId, event, payload) => void io.to(`user:${userId}`).emit(event, payload) });
    return () => disposeDuelEngine(ctx);
  },

  onConnection(_io, socket, ctx) {
    const user = socket.data.user as AuthUser;
    const engine = () => getDuelEngine(ctx);
    // Per-user limits (no-ops while ctx.config.rateLimitEnabled is false).
    const actionLimiter = sharedLimiter(ctx, "duel-action", [{ limit: 30, windowMs: 60_000 }]);
    const challengeLimiter = sharedLimiter(ctx, "duel-challenge", [
      { limit: 6, windowMs: 60_000 },
      { limit: 40, windowMs: 60 * 60_000 },
    ]);
    const limit = (limiter: typeof actionLimiter) => {
      if (!limiter.tryHit(user.id)) throw rateLimited();
    };

    let present = false;
    const enter = () => {
      if (present) return;
      present = true;
      engine().join(user.id, socket.id);
    };
    socket.on("disconnect", () => {
      if (present) engine().leave(user.id, socket.id);
    });

    on(socket, "duel:hello", () => {
      enter();
      return engine().snapshot(user.id);
    });

    on(socket, "duel:queue", async (payload) => {
      const { topicId } = parsePayload(topicRef, payload);
      limit(actionLimiter);
      enter();
      return await engine().queue(user.id, topicId);
    });

    on(socket, "duel:cancel", () => {
      enter();
      return engine().cancel(user.id);
    });

    on(socket, "duel:challenge", async (payload) => {
      const { topicId, userId } = parsePayload(challengeSchema, payload);
      limit(challengeLimiter);
      enter();
      return await engine().challenge(user.id, topicId, userId);
    });

    on(socket, "duel:respond", async (payload) => {
      const { challengeId, accept } = parsePayload(respondSchema, payload);
      limit(actionLimiter);
      enter();
      return await engine().respond(user.id, challengeId, accept);
    });

    on(socket, "duel:answer", (payload) => {
      const { matchId, round, choice } = parsePayload(answerSchema, payload);
      enter();
      return engine().answer(user.id, matchId, round, choice);
    });

    on(socket, "duel:forfeit", (payload) => {
      const { matchId } = parsePayload(matchRef, payload);
      enter();
      return engine().forfeit(user.id, matchId);
    });
  },
};
