import type { Server, Socket } from "socket.io";
import { z } from "zod";
import type { AppContext, LearningEvent } from "../../context.ts";
import { HttpError, badRequest, forbidden, notFound } from "../../lib/errors.ts";
import { isEnrolled } from "../../lib/progress.ts";
import { rateLimited, sharedLimiter } from "../../lib/rate-limit.ts";
import type { AuthUser } from "../../middleware/auth.ts";
import type { SocketExtension } from "../realtime/extensions.ts";
import {
  MAX_CALL_PARTICIPANTS,
  MAX_SIGNAL_BYTES,
  callRegistry,
  iceServers,
  removeFromRoom,
  roomParticipants,
  type CallParticipant,
} from "./state.ts";

/*
 * Live rooms ("Jonli xona"): WebRTC mesh signaling for a course's enrolled learners.
 * Media flows peer-to-peer; the server only tracks who is in which room and relays
 * offers/answers/ICE candidates between sockets of the same room.
 *
 * Client -> server (all with ack {ok, ...} | {ok:false, error}):
 *   call:join   {courseId, audio?, video?}  -> {courseId, selfId, participants (others), maxParticipants, iceServers}
 *   call:leave  -
 *   call:signal {to: socketId, data: {description} | {candidate}}
 *   call:state  {audio, video, screen}
 * Server -> client:
 *   call:participant-joined CallParticipant
 *   call:participant-left   {socketId, userId}
 *   call:state              CallParticipant (the updated one)
 *   call:signal             {from: socketId, data}
 *   call:ended              {reason: "joined_elsewhere" | "unenrolled"}  (this socket was removed)
 */

const callRoom = (courseId: number) => `call:${courseId}`;

const joinSchema = z.object({
  courseId: z.number().int().positive(),
  audio: z.boolean().optional(),
  video: z.boolean().optional(),
});

const stateSchema = z.object({ audio: z.boolean(), video: z.boolean(), screen: z.boolean() });

const descriptionSchema = z
  .object({
    type: z.enum(["offer", "answer", "pranswer", "rollback"]),
    sdp: z.string().max(MAX_SIGNAL_BYTES).optional(),
  })
  .strict();
const candidateSchema = z
  .object({
    candidate: z.string().max(4096),
    sdpMid: z.string().max(256).nullish(),
    sdpMLineIndex: z.number().int().min(0).max(1024).nullish(),
    usernameFragment: z.string().max(256).nullish(),
  })
  .strict();
const signalSchema = z.object({
  to: z.string().min(1).max(64),
  data: z.union([
    z.object({ description: descriptionSchema }).strict(),
    // null = end of candidates
    z.object({ candidate: candidateSchema.nullable() }).strict(),
  ]),
});

/** Per-socket limits (ICE trickle is bursty: a few dozen candidates per peer). */
const LIMITS = {
  join: [{ limit: 10, windowMs: 10_000 }],
  signal: [
    { limit: 200, windowMs: 10_000 },
    { limit: 600, windowMs: 60_000 },
  ],
  state: [{ limit: 20, windowMs: 10_000 }],
};

type Ack = (response: Record<string, unknown>) => void;

function errorPayload(err: unknown) {
  if (err instanceof HttpError) {
    return { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) };
  }
  console.error("[socket:calls]", err);
  return { code: "INTERNAL", message: "Serverda xatolik" };
}

function parsePayload<S extends z.ZodType>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw badRequest(
      "Noto'g'ri ma'lumot",
      result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    );
  }
  return result.data;
}

function payloadBytes(data: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(data) ?? "", "utf8");
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

export const callsSocket: SocketExtension = {
  name: "calls",

  attach(io, ctx) {
    const reg = callRegistry(ctx);
    // Unenrolling ends the learner's seat in that course's live room right away (every tab).
    const onEnrollmentEnded = ({ userId, courseId }: { userId: number; courseId: number }) => {
      try {
        const members = reg.rooms.get(courseId);
        if (!members) return;
        for (const p of [...members.values()]) {
          if (p.userId !== userId) continue;
          removeFromRoom(reg, p.socketId);
          const s = io.sockets.sockets.get(p.socketId);
          if (s) {
            void s.leave(callRoom(courseId));
            s.emit("call:ended", { reason: "unenrolled" });
          }
          io.to(callRoom(courseId)).emit("call:participant-left", { socketId: p.socketId, userId });
        }
      } catch (err) {
        console.error("[socket:calls] enrollment cleanup failed", err);
      }
    };
    ctx.bus.on("enrollment:ended", onEnrollmentEnded);
    return () => {
      ctx.bus.off("enrollment:ended", onEnrollmentEnded);
      reg.rooms.clear();
      reg.roomOf.clear();
    };
  },

  onConnection(io: Server, socket: Socket, ctx: AppContext) {
    const user = socket.data.user as AuthUser;
    const exp = (socket.data.exp as number | null | undefined) ?? null;
    const reg = callRegistry(ctx);

    const limit = (action: keyof typeof LIMITS) => {
      const limiter = sharedLimiter(ctx, `calls:${action}`, LIMITS[action]);
      if (!limiter.tryHit(socket.id)) throw rateLimited("Juda ko'p so'rov, biroz kuting");
    };

    /** True (and the socket is dropped) once the handshake token has expired. */
    const expired = () => {
      if (exp !== null && ctx.now().getTime() >= exp * 1000) {
        socket.emit("auth:expired");
        socket.disconnect();
        return true;
      }
      return false;
    };

    /** Never throws: payload is the first non-function arg, the ack the last function arg. */
    const on = (event: string, handler: (payload: unknown) => Record<string, unknown> | void) => {
      socket.on(event, (...args: unknown[]) => {
        const last = args[args.length - 1];
        const ack = typeof last === "function" ? (last as Ack) : undefined;
        const payload = typeof args[0] === "function" ? undefined : args[0];
        if (expired()) return;
        let response: Record<string, unknown>;
        try {
          response = { ok: true, ...(handler(payload) ?? {}) };
        } catch (err) {
          response = { ok: false, error: errorPayload(err) };
        }
        if (ack) {
          try {
            ack(response);
          } catch {
            // ignore broken ack callbacks
          }
        }
      });
    };

    /** Take this socket out of its call room and tell the others. */
    const leave = (target: Socket = socket) => {
      const removed = removeFromRoom(reg, target.id);
      if (!removed) return null;
      void target.leave(callRoom(removed.courseId));
      io.to(callRoom(removed.courseId)).emit("call:participant-left", {
        socketId: target.id,
        userId: removed.participant.userId,
      });
      return removed;
    };

    on("call:join", (payload) => {
      const input = parsePayload(joinSchema, payload);
      limit("join");
      const { courseId } = input;
      if (!ctx.db.prepare("SELECT 1 FROM courses WHERE id = ?").get(courseId)) throw notFound("Kurs topilmadi");
      if (!isEnrolled(ctx.db, user.id, courseId)) throw forbidden("Jonli xona faqat kursga yozilganlar uchun");

      const already = reg.roomOf.get(socket.id);
      const members = reg.rooms.get(courseId);
      if (already !== courseId) {
        // The same user from another tab/device is replaced, so it does not take a second seat.
        const sameUser = [...(members?.values() ?? [])].filter((p) => p.userId === user.id && p.socketId !== socket.id);
        const taken = (members?.size ?? 0) - sameUser.length;
        if (taken >= MAX_CALL_PARTICIPANTS) {
          throw new HttpError(409, "ROOM_FULL", `Xona to'la: ko'pi bilan ${MAX_CALL_PARTICIPANTS} kishi`);
        }
        if (already !== undefined) leave();
        for (const p of sameUser) {
          const other = io.sockets.sockets.get(p.socketId);
          if (other) {
            leave(other);
            other.emit("call:ended", { reason: "joined_elsewhere" });
          } else {
            removeFromRoom(reg, p.socketId);
          }
        }

        const participant: CallParticipant = {
          socketId: socket.id,
          userId: user.id,
          displayName: user.displayName,
          audio: input.audio ?? false,
          video: input.video ?? false,
          screen: false,
        };
        let room = reg.rooms.get(courseId);
        if (!room) {
          room = new Map();
          reg.rooms.set(courseId, room);
        }
        room.set(socket.id, participant);
        reg.roomOf.set(socket.id, courseId);
        socket.to(callRoom(courseId)).emit("call:participant-joined", participant);
        void socket.join(callRoom(courseId));

        try {
          const event: LearningEvent = { kind: "live_room_joined", userId: user.id, courseId };
          ctx.bus.emit("learning:event", event);
        } catch (err) {
          console.error("[socket:calls] learning:event listener failed", err);
        }
      } else if (input.audio !== undefined || input.video !== undefined) {
        // Re-join of the same room (e.g. after a client-side reset): refresh the media state.
        const me = reg.rooms.get(courseId)?.get(socket.id);
        if (me) {
          me.audio = input.audio ?? me.audio;
          me.video = input.video ?? me.video;
          socket.to(callRoom(courseId)).emit("call:state", { ...me });
        }
      }

      return {
        courseId,
        selfId: socket.id,
        participants: roomParticipants(reg, courseId)
          .filter((p) => p.socketId !== socket.id)
          .map((p) => ({ ...p })),
        maxParticipants: MAX_CALL_PARTICIPANTS,
        iceServers: iceServers(),
      };
    });

    on("call:leave", () => {
      const removed = leave();
      return { left: removed ? removed.courseId : null };
    });

    on("call:signal", (payload) => {
      if (payloadBytes(payload) > MAX_SIGNAL_BYTES) {
        throw new HttpError(413, "PAYLOAD_TOO_LARGE", "Signal juda katta");
      }
      const { to, data } = parsePayload(signalSchema, payload);
      limit("signal");
      const courseId = reg.roomOf.get(socket.id);
      if (courseId === undefined) throw forbidden("Avval jonli xonaga qo'shiling");
      // Defense in depth (unenrolling also removes the seat via the bus).
      if (!isEnrolled(ctx.db, user.id, courseId)) {
        leave();
        socket.emit("call:ended", { reason: "unenrolled" });
        throw forbidden("Jonli xona faqat kursga yozilganlar uchun");
      }
      if (to === socket.id || reg.roomOf.get(to) !== courseId) throw notFound("Ishtirokchi xonada emas");
      const target = io.sockets.sockets.get(to);
      if (!target) {
        removeFromRoom(reg, to);
        throw notFound("Ishtirokchi xonada emas");
      }
      target.emit("call:signal", { from: socket.id, data });
    });

    on("call:state", (payload) => {
      const state = parsePayload(stateSchema, payload);
      limit("state");
      const courseId = reg.roomOf.get(socket.id);
      const me = courseId === undefined ? undefined : reg.rooms.get(courseId)?.get(socket.id);
      if (courseId === undefined || !me) throw forbidden("Avval jonli xonaga qo'shiling");
      // Enrollment can end mid-call: drop the socket from the room.
      if (!isEnrolled(ctx.db, user.id, courseId)) {
        leave();
        socket.emit("call:ended", { reason: "unenrolled" });
        throw forbidden("Jonli xona faqat kursga yozilganlar uchun");
      }
      me.audio = state.audio;
      me.video = state.video;
      me.screen = state.screen;
      io.to(callRoom(courseId)).emit("call:state", { ...me });
      return { participant: { ...me } };
    });

    socket.on("disconnect", () => {
      try {
        leave();
      } catch (err) {
        console.error("[socket:calls] cleanup failed", err);
      }
    });
  },
};
