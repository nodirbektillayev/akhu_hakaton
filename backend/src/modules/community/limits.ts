import type { AppContext } from "../../context.ts";
import { rateLimited, sharedLimiter } from "../../lib/rate-limit.ts";

/**
 * Per-USER chat limits shared by REST and Socket.IO (opening more sockets or mixing
 * transports does not raise a user's budget).
 */
const LIMITS = {
  /** New messages: bursts of 10 per 10 s, at most 30 per minute. */
  send: [
    { limit: 10, windowMs: 10_000 },
    { limit: 30, windowMs: 60_000 },
  ],
  /** Edits and deletes (each one is broadcast to the channel). */
  modify: [
    { limit: 10, windowMs: 10_000 },
    { limit: 30, windowMs: 60_000 },
  ],
  /** Typing indicators. */
  typing: [{ limit: 5, windowMs: 5_000 }],
} as const;

export type ChatAction = keyof typeof LIMITS;

const MESSAGES: Record<ChatAction, string> = {
  send: "Juda ko'p xabar, biroz kuting",
  modify: "Juda ko'p o'zgartirish, biroz kuting",
  typing: "Juda ko'p so'rov, biroz kuting",
};

/** Throws 429 RATE_LIMITED when the user exceeded the limit for this chat action. */
export function assertChatRate(ctx: AppContext, action: ChatAction, userId: number): void {
  const limiter = sharedLimiter(ctx, `chat:${action}`, [...LIMITS[action]]);
  if (!limiter.tryHit(userId)) throw rateLimited(MESSAGES[action]);
}
