import type { AppContext } from "../../context.ts";
import { addDays } from "../../lib/time.ts";
import { createNotification } from "../achievements/service.ts";

/** Shop item id of the streak freeze (consumable, quantity in user_items). */
export const STREAK_FREEZE_ID = "streak_freeze";
export const STREAK_FREEZE_MAX = 2;

export function ownedQuantity(ctx: AppContext, userId: number, itemId: string): number {
  const row = ctx.db.prepare("SELECT quantity FROM user_items WHERE user_id = ? AND item_id = ?").get(userId, itemId) as
    | { quantity: number }
    | undefined;
  return row?.quantity ?? 0;
}

/**
 * Streak freeze: when the user missed EXACTLY one day (yesterday) and owns a freeze, the
 * freeze is consumed and the streak bridges that day: last_streak_day moves to yesterday
 * (the streak count itself does not grow for the frozen day) and the covered day is
 * recorded in streak_freeze_uses.
 *
 * Rules:
 * - only when last_streak_day === today - 2 and current_streak > 0 (something to protect);
 * - never when last_streak_day itself was a frozen day: two consecutive missed days break
 *   the streak however many freezes the user owns (same result whether or not the user
 *   opened the app in between);
 * - a gap of 2+ days is never covered.
 *
 * Called from recordHeartbeat inside its transaction, AFTER yesterday's goal had its
 * chance to be claimed (a heartbeat crossing midnight may still complete yesterday) and
 * BEFORE today's claim, so the streak continues seamlessly. Returns true when consumed.
 */
export function applyStreakFreeze(ctx: AppContext, userId: number, today: string): boolean {
  const db = ctx.db;
  const user = db.prepare("SELECT current_streak, last_streak_day FROM users WHERE id = ?").get(userId) as
    | { current_streak: number; last_streak_day: string | null }
    | undefined;
  if (!user || !user.last_streak_day || user.current_streak <= 0) return false;
  const yesterday = addDays(today, -1);
  if (user.last_streak_day !== addDays(today, -2)) return false;
  const lastWasFrozen = db
    .prepare("SELECT 1 FROM streak_freeze_uses WHERE user_id = ? AND day = ?")
    .get(userId, user.last_streak_day);
  if (lastWasFrozen) return false;

  const consumed = db
    .prepare("UPDATE user_items SET quantity = quantity - 1 WHERE user_id = ? AND item_id = ? AND quantity > 0")
    .run(userId, STREAK_FREEZE_ID);
  if (Number(consumed.changes) !== 1) return false;
  const nowIso = ctx.now().toISOString();
  db.prepare("INSERT INTO streak_freeze_uses (user_id, day, used_at) VALUES (?, ?, ?)").run(userId, yesterday, nowIso);
  db.prepare("UPDATE users SET last_streak_day = ? WHERE id = ?").run(yesterday, userId);
  createNotification(ctx, userId, {
    kind: "streak_freeze",
    title: "Streak muzlatgich ishlatildi",
    body: `Kecha o'tkazib yuborildi, lekin ${user.current_streak} kunlik streak saqlab qolindi.`,
    link: "/quests",
  });
  return true;
}

/** Days covered by a freeze, newest first. */
export function recentFreezeUses(ctx: AppContext, userId: number, limit = 5): string[] {
  const rows = ctx.db
    .prepare("SELECT day FROM streak_freeze_uses WHERE user_id = ? ORDER BY day DESC LIMIT ?")
    .all(userId, limit) as Array<{ day: string }>;
  return rows.map((r) => r.day);
}
