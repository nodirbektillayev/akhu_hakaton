import { io, type Socket } from "socket.io-client";
import { ApiError, tokenStore } from "./client";
import type { ChatMessage } from "./types";

/* Socket.IO contract of the community module (backend: src/modules/community/socket.ts). */

export interface AckError {
  code: string;
  message: string;
  details?: unknown;
}
export type Ack<T extends object = object> = ({ ok: true } & T) | { ok: false; error: AckError };

export interface TypingEvent {
  channelId: number;
  user: { id: number; displayName: string };
}

export interface ServerToClientEvents {
  "message:new": (message: ChatMessage) => void;
  "message:updated": (message: ChatMessage) => void;
  "message:deleted": (payload: { channelId: number; messageId: number }) => void;
  typing: (payload: TypingEvent) => void;
  "auth:expired": () => void;
  /** Server dropped this socket after a password change / logout-all; reconnect with the current token. */
  "auth:revoked": () => void;
  "notification:new": (notification: unknown) => void;
}

export interface ClientToServerEvents {
  "channel:join": (payload: { channelId: number }, ack: (res: Ack<{ channelId: number }>) => void) => void;
  "channel:leave": (payload: { channelId: number }, ack: (res: Ack<{ channelId: number }>) => void) => void;
  "message:send": (
    payload: { channelId: number; body: string; replyToId?: number | null },
    ack: (res: Ack<{ message: ChatMessage }>) => void,
  ) => void;
  typing: (payload: { channelId: number }, ack: (res: Ack) => void) => void;
}

export type ChatSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/** Handshake rejection reasons sent by the backend middleware. */
export const SOCKET_UNAUTHORIZED = "unauthorized";
export const SOCKET_TOO_MANY = "too_many_connections";

/** One connection per page; Vite proxies /socket.io to the backend. Not connected until `.connect()`. */
export function createChatSocket(): ChatSocket {
  return io({
    // Read the token on every (re)connect so a re-login is picked up.
    auth: (cb) => cb({ token: tokenStore.get() ?? "" }),
    transports: ["websocket"],
    autoConnect: false,
    reconnectionDelayMax: 8000,
  });
}

/** Turn a failed ack into the same error type the REST client throws. */
export function ackError(error: AckError): ApiError {
  const status = error.code === "RATE_LIMITED" ? 429 : error.code === "FORBIDDEN" ? 403 : error.code === "NOT_FOUND" ? 404 : 400;
  return new ApiError(status, error.code, error.message, error.details);
}
