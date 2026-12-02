import { EventEmitter } from "node:events";
import type { Config } from "./config.ts";
import type { Db } from "./db/index.ts";

/** One generated multiple-choice question. Contains the answer: server-side only. */
export interface GeneratedQuestion {
  question: string;
  options: string[]; // exactly 4
  correctIndex: number; // 0..3
  explanation: string;
}

export interface QuizGenerator {
  generate(
    input: {
      courseTitle: string;
      topicTitle: string;
      summary: string;
    },
    /** Aborted when the caller gives up (timeout): the request must be cancelled. */
    options?: { signal?: AbortSignal },
  ): Promise<GeneratedQuestion[]>;
}

/** Verified claims from a Google ID token. */
export interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
}

/** Verifies a Google ID token (signature, audience, expiry). Throws on an invalid token. */
export type GoogleVerifier = (idToken: string) => Promise<GoogleIdentity>;

export type LearningEventKind =
  | "video_watched"
  | "battle_finished"
  | "battle_won"
  | "message_sent"
  | "active_minutes" // amount = minutes credited by this heartbeat
  | "duel_finished"
  | "duel_won"
  | "mini_game_finished"
  | "live_room_joined";

export interface LearningEvent {
  userId: number;
  kind: LearningEventKind;
  /** Defaults to 1. */
  amount?: number;
  courseId?: number;
}

/** Events published on ctx.bus (REST -> Socket.IO fan-out). */
export interface BusEvents {
  "message:new": { channelId: number; message: unknown };
  "message:updated": { channelId: number; message: unknown };
  "message:deleted": { channelId: number; messageId: number };
  /** A notification for one user (pushed to the socket room `user:<id>`). */
  "notification:new": { userId: number; notification: unknown };
  /** token_version was bumped (password change / logout-all): drop sockets with older tokens. */
  "session:revoked": { userId: number; tokenVersion: number };
  /**
   * Something a learner did, for daily quests / leagues. Emit AFTER the transaction that
   * recorded it has committed (listeners open their own transactions). Never throw from it.
   */
  "learning:event": LearningEvent;
  /** A learner left a course (unenrolled): drop their live-room seats etc. */
  "enrollment:ended": { userId: number; courseId: number };
}

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}
/** Sends one email. null in AppContext = no mail transport configured. */
export type Mailer = (msg: MailMessage) => Promise<void>;

export interface AppContext {
  db: Db;
  config: Config;
  /** Injected clock so streak/heartbeat logic is testable. */
  now: () => Date;
  /** null when AI is not configured: quiz falls back to the topic's static questions. */
  quizGenerator: QuizGenerator | null;
  /** null when GOOGLE_CLIENT_ID is not configured. */
  googleVerifier: GoogleVerifier | null;
  /** null when no mail transport is configured (dev: links are logged instead). */
  mailer: Mailer | null;
  bus: EventEmitter;
}

export function createContext(
  partial: Pick<AppContext, "db" | "config"> & Partial<AppContext>,
): AppContext {
  return {
    now: () => new Date(),
    quizGenerator: null,
    googleVerifier: null,
    mailer: null,
    bus: new EventEmitter(),
    ...partial,
  };
}
