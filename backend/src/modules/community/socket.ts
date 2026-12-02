import type { Server, Socket } from "socket.io";
import { z } from "zod";
import type { AppContext, BusEvents } from "../../context.ts";
import { HttpError, badRequest, forbidden } from "../../lib/errors.ts";
import { isEnrolled } from "../../lib/progress.ts";
import { verifyTokenWithExp, type AuthUser } from "../../middleware/auth.ts";
import { assertChatRate } from "./limits.ts";
import { SOCKET_EXTENSIONS } from "../realtime/extensions.ts";
import { assertChannelAccess, createMessage, getChannel, messageBodySchema } from "./service.ts";

const channelRef = z.object({ channelId: z.number().int().positive() });
const sendSchema = z.object({
  channelId: z.number().int().positive(),
  body: messageBodySchema,
  replyToId: z.number().int().positive().nullish(),
});

const room = (channelId: number) => `channel:${channelId}`;
const userRoom = (userId: number) => `user:${userId}`;

/** Concurrent Socket.IO connections allowed per user. A tab may hold two (chat + notifications bell). */
export const MAX_SOCKETS_PER_USER = 10;

type Ack = (response: Record<string, unknown>) => void;

function errorPayload(err: unknown) {
  if (err instanceof HttpError) {
    return { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) };
  }
  console.error(err);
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

/**
 * Register a client event handler that never throws: the payload is the first
 * non-function argument, the ack (if any) is the last function argument.
 */
function on(
  socket: Socket,
  event: string,
  handler: (payload: unknown) => Record<string, unknown> | void,
): void {
  socket.on(event, (...args: unknown[]) => {
    const last = args[args.length - 1];
    const ack = typeof last === "function" ? (last as Ack) : undefined;
    const payload = typeof args[0] === "function" ? undefined : args[0];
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
}

/**
 * Real-time community: auth on handshake, channel rooms, sending via the shared
 * service, typing indicators, and fan-out of bus events (so REST writes are pushed
 * too). Returns a function that detaches the bus listeners.
 */
export function attachCommunitySocket(io: Server, ctx: AppContext): () => void {
  /** Live socket ids per user, for the concurrent-connection cap. */
  const socketsByUser = new Map<number, Set<string>>();

  io.use((socket, next) => {
    let verified: ReturnType<typeof verifyTokenWithExp> = null;
    try {
      const raw: unknown = socket.handshake.auth?.token;
      verified = verifyTokenWithExp(ctx, typeof raw === "string" ? raw : undefined);
    } catch (err) {
      console.error(err);
    }
    if (!verified) return next(new Error("unauthorized"));
    if ((socketsByUser.get(verified.user.id)?.size ?? 0) >= MAX_SOCKETS_PER_USER) {
      return next(new Error("too_many_connections"));
    }
    socket.data.user = verified.user;
    socket.data.exp = verified.exp;
    socket.data.tv = verified.tv;
    next();
  });

  /**
   * Emit to every socket in the channel room whose user is still enrolled; sockets
   * of users who have since unenrolled are dropped from the room instead.
   */
  function emitToChannel(channelId: number, event: string, payload: unknown, exceptSocketId?: string): void {
    const members = io.sockets.adapter.rooms.get(room(channelId));
    if (!members || members.size === 0) return;
    const channel = getChannel(ctx.db, channelId);
    if (!channel) return;
    const enrolledCache = new Map<number, boolean>();
    for (const socketId of [...members]) {
      if (socketId === exceptSocketId) continue;
      const s = io.sockets.sockets.get(socketId);
      if (!s) continue;
      const user = s.data.user as AuthUser;
      let ok = enrolledCache.get(user.id);
      if (ok === undefined) {
        ok = isEnrolled(ctx.db, user.id, channel.course_id);
        enrolledCache.set(user.id, ok);
      }
      if (ok) s.emit(event, payload);
      else void s.leave(room(channelId));
    }
  }

  const onNew = (p: BusEvents["message:new"]) => emitToChannel(p.channelId, "message:new", p.message);
  const onUpdated = (p: BusEvents["message:updated"]) => emitToChannel(p.channelId, "message:updated", p.message);
  const onDeleted = (p: BusEvents["message:deleted"]) =>
    emitToChannel(p.channelId, "message:deleted", { channelId: p.channelId, messageId: p.messageId });
  const safe =
    <T>(fn: (p: T) => void) =>
    (p: T) => {
      try {
        fn(p);
      } catch (err) {
        console.error(err);
      }
    };
  // Notifications: every socket sits in its user's private room.
  const onNotification = (p: BusEvents["notification:new"]) =>
    io.to(userRoom(p.userId)).emit("notification:new", p.notification);
  // Password change / logout-all: disconnect this user's sockets that still carry an older token.
  const onRevoked = (p: BusEvents["session:revoked"]) => {
    const members = io.sockets.adapter.rooms.get(userRoom(p.userId));
    if (!members) return;
    for (const socketId of [...members]) {
      const s = io.sockets.sockets.get(socketId);
      if (!s || (s.data.tv as number) >= p.tokenVersion) continue;
      s.emit("auth:revoked");
      s.disconnect(true);
    }
  };
  const listeners = [
    ["message:new", safe(onNew)],
    ["message:updated", safe(onUpdated)],
    ["message:deleted", safe(onDeleted)],
    ["notification:new", safe(onNotification)],
    ["session:revoked", safe(onRevoked)],
  ] as const;
  for (const [event, fn] of listeners) ctx.bus.on(event, fn as (p: unknown) => void);
  const extensionCleanups = SOCKET_EXTENSIONS.map((ext) => ext.attach?.(io, ctx));

  io.on("connection", (socket) => {
    const user = socket.data.user as AuthUser;
    const exp = socket.data.exp as number | null;

    let mine = socketsByUser.get(user.id);
    if (!mine) {
      mine = new Set();
      socketsByUser.set(user.id, mine);
    }
    mine.add(socket.id);
    void socket.join(userRoom(user.id));
    for (const ext of SOCKET_EXTENSIONS) {
      try {
        ext.onConnection(io, socket, ctx);
      } catch (err) {
        console.error(`[socket:${ext.name}]`, err);
      }
    }
    socket.on("disconnect", () => {
      const set = socketsByUser.get(user.id);
      set?.delete(socket.id);
      if (set && set.size === 0) socketsByUser.delete(user.id);
    });

    // The token is only checked at handshake; enforce its expiry on every later event.
    socket.use((_packet, next) => {
      if (exp !== null && ctx.now().getTime() >= exp * 1000) {
        socket.emit("auth:expired");
        socket.disconnect();
        return;
      }
      next();
    });

    on(socket, "channel:join", (payload) => {
      const { channelId } = parsePayload(channelRef, payload);
      assertChannelAccess(ctx, user.id, channelId);
      void socket.join(room(channelId));
      return { channelId };
    });

    on(socket, "channel:leave", (payload) => {
      const { channelId } = parsePayload(channelRef, payload);
      void socket.leave(room(channelId));
      return { channelId };
    });

    on(socket, "message:send", (payload) => {
      const input = parsePayload(sendSchema, payload);
      assertChatRate(ctx, "send", user.id);
      // createMessage re-checks enrollment and publishes on the bus (fan-out above).
      const message = createMessage(ctx, user, input);
      return { message };
    });

    on(socket, "typing", (payload) => {
      const { channelId } = parsePayload(channelRef, payload);
      if (!socket.rooms.has(room(channelId))) throw forbidden("Avval kanalga qo'shiling");
      assertChatRate(ctx, "typing", user.id);
      assertChannelAccess(ctx, user.id, channelId);
      emitToChannel(channelId, "typing", { channelId, user: { id: user.id, displayName: user.displayName } }, socket.id);
    });
  });

  return () => {
    for (const [event, fn] of listeners) ctx.bus.off(event, fn as (p: unknown) => void);
    for (const cleanup of extensionCleanups) cleanup?.();
  };
}
