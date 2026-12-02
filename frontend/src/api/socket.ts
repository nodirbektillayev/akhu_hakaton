import { io, type Socket } from "socket.io-client";
import { ApiError, tokenStore } from "./client";
import type { ChatMessage } from "./types";
import type {
  ChallengeUpdate,
  DuelChallengeResult,
  DuelFinished,
  DuelInvite,
  DuelMatch,
  DuelQuestion,
  DuelQueueResult,
  DuelRespondResult,
  DuelRoundResult,
  DuelSnapshot,
  OpponentStatus,
} from "./duel";
import type { CallEndedReason, CallJoinAck, CallMediaState, CallParticipant, CallSignalData } from "./calls";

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
  /* Live PvP duel (backend: src/modules/duel/socket.ts) */
  "duel:matched": (match: DuelMatch) => void;
  "duel:question": (question: DuelQuestion) => void;
  "duel:answered": (payload: { matchId: string; round: number; userId: number }) => void;
  "duel:round_result": (result: DuelRoundResult) => void;
  "duel:finished": (result: DuelFinished) => void;
  "duel:opponent_status": (payload: OpponentStatus) => void;
  "duel:bot_offer": (payload: { topicId: number }) => void;
  "duel:queue_expired": (payload: { topicId: number; reason: "timeout" | "error" }) => void;
  "duel:invite": (invite: DuelInvite) => void;
  "duel:challenge_update": (update: ChallengeUpdate) => void;
  /* Live rooms (backend: src/modules/calls/socket.ts). */
  "call:participant-joined": (participant: CallParticipant) => void;
  "call:participant-left": (payload: { socketId: string; userId: number }) => void;
  "call:state": (participant: CallParticipant) => void;
  "call:signal": (payload: { from: string; data: CallSignalData }) => void;
  /** This socket was removed from its room (same user joined elsewhere / no longer enrolled). */
  "call:ended": (payload: { reason: CallEndedReason }) => void;
}

export interface ClientToServerEvents {
  "channel:join": (payload: { channelId: number }, ack: (res: Ack<{ channelId: number }>) => void) => void;
  "channel:leave": (payload: { channelId: number }, ack: (res: Ack<{ channelId: number }>) => void) => void;
  "message:send": (
    payload: { channelId: number; body: string; replyToId?: number | null },
    ack: (res: Ack<{ message: ChatMessage }>) => void,
  ) => void;
  typing: (payload: { channelId: number }, ack: (res: Ack) => void) => void;
  /* Live PvP duel */
  "duel:hello": (payload: Record<string, never>, ack: (res: Ack<DuelSnapshot>) => void) => void;
  "duel:queue": (payload: { topicId: number }, ack: (res: Ack<DuelQueueResult>) => void) => void;
  "duel:cancel": (payload: Record<string, never>, ack: (res: Ack<{ left: boolean; withdrawn: boolean }>) => void) => void;
  "duel:challenge": (payload: { topicId: number; userId: number }, ack: (res: Ack<DuelChallengeResult>) => void) => void;
  "duel:respond": (payload: { challengeId: string; accept: boolean }, ack: (res: Ack<DuelRespondResult>) => void) => void;
  "duel:answer": (
    payload: { matchId: string; round: number; choice: number },
    ack: (res: Ack<{ accepted: true; round: number }>) => void,
  ) => void;
  "duel:forfeit": (payload: { matchId: string }, ack: (res: Ack<{ forfeited: true }>) => void) => void;
  "call:join": (
    payload: { courseId: number; audio?: boolean; video?: boolean },
    ack: (res: Ack<CallJoinAck>) => void,
  ) => void;
  "call:leave": (ack?: (res: Ack<{ left: number | null }>) => void) => void;
  "call:signal": (payload: { to: string; data: CallSignalData }, ack?: (res: Ack) => void) => void;
  "call:state": (payload: CallMediaState, ack?: (res: Ack<{ participant: CallParticipant }>) => void) => void;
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
