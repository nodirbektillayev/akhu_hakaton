import type { Db } from "../db/index.ts";
import { dayKey } from "./time.ts";

export type CoinReason = "daily_goal" | "quiz_pass" | "battle_win" | "achievement";

/**
 * Credit coins to a user and record the transaction.
 * Call inside tx() together with whatever state change justifies the award,
 * so an award can never be recorded twice.
 */
export function awardCoins(
  db: Db,
  userId: number,
  amount: number,
  reason: CoinReason,
  now: Date,
  /** Tashkent day the award belongs to; defaults to the day of `now`. */
  day: string = dayKey(now),
): void {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error("amount must be a positive integer");
  db.prepare(
    "INSERT INTO coin_transactions (user_id, amount, reason, day, created_at) VALUES (?, ?, ?, ?, ?)",
  ).run(userId, amount, reason, day, now.toISOString());
  db.prepare("UPDATE users SET coins = coins + ? WHERE id = ?").run(amount, userId);
}
