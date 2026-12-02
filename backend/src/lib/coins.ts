import type { Db } from "../db/index.ts";
import { dayKey } from "./time.ts";

export type CoinReason =
  | "daily_goal"
  | "quiz_pass"
  | "battle_win"
  | "achievement"
  | "quest" // daily quests (engagement)
  | "duel_win" // live PvP duel (duel)
  | "mini_game"; // memory / speed round (games)

/** Reasons that spend coins (negative amounts, see spendCoins). */
export type CoinSpendReason = "shop_purchase";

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

/**
 * Spendable balance. users.coins is LIFETIME EARNED (it drives rank, the all-time
 * leaderboard and rank achievements, so spending never lowers a rank); users.coins_spent
 * (migration 009) is the running total spent. Balance = coins - coins_spent, never < 0.
 */
export function coinBalance(db: Db, userId: number): number {
  const row = db.prepare("SELECT coins - coins_spent AS balance FROM users WHERE id = ?").get(userId) as
    | { balance: number }
    | undefined;
  return Math.max(0, row?.balance ?? 0);
}

/**
 * Spend coins: records a NEGATIVE coin_transactions row and raises users.coins_spent.
 * The conditional UPDATE only succeeds while the balance covers the amount, so the
 * balance can never go negative (even with concurrent spends). Returns false (and
 * changes nothing) when the balance is too low. Call inside tx() together with whatever
 * the coins buy. Sums over coin_transactions that mean "earned" must filter amount > 0.
 */
export function spendCoins(
  db: Db,
  userId: number,
  amount: number,
  reason: CoinSpendReason,
  now: Date,
  day: string = dayKey(now),
): boolean {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error("amount must be a positive integer");
  const res = db
    .prepare("UPDATE users SET coins_spent = coins_spent + ? WHERE id = ? AND coins - coins_spent >= ?")
    .run(amount, userId, amount);
  if (Number(res.changes) !== 1) return false;
  db.prepare(
    "INSERT INTO coin_transactions (user_id, amount, reason, day, created_at) VALUES (?, ?, ?, ?, ?)",
  ).run(userId, -amount, reason, day, now.toISOString());
  return true;
}
