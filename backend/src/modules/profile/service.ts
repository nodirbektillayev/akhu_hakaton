import bcrypt from "bcryptjs";
import { z } from "zod";
import type { AppContext } from "../../context.ts";
import { HttpError, badRequest, conflict, notFound } from "../../lib/errors.ts";
import { enrolledCoursesWithProgress } from "../../lib/progress.ts";
import { getRank, type RankInfo } from "../../lib/ranks.ts";
import { dayKey } from "../../lib/time.ts";
import { signToken } from "../../middleware/auth.ts";
import { publicUser } from "../auth/routes.ts";
import { effectiveStreak } from "../gamification/service.ts";

/** bcrypt only uses the first 72 bytes; same rule as registration. */
const BCRYPT_MAX_BYTES = 72;

export const updateProfileSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, "Ism bo'sh bo'lmasligi kerak")
    .max(64, "Ism ko'pi bilan 64 belgi"),
});

export const changePasswordSchema = z.object({
  // "" is treated like a missing value (Google-only accounts have no current password).
  currentPassword: z.string().max(128).optional(),
  newPassword: z
    .string()
    .min(8, "Kamida 8 belgi")
    .max(128, "Parol juda uzun (ko'pi bilan 72 bayt)")
    .refine((p) => Buffer.byteLength(p, "utf8") <= BCRYPT_MAX_BYTES, "Parol juda uzun (ko'pi bilan 72 bayt)"),
});

interface UserRow {
  id: number;
  username: string;
  email: string;
  password_hash: string;
  display_name: string;
  coins: number;
  current_streak: number;
  longest_streak: number;
  last_streak_day: string | null;
  google_sub: string | null;
  token_version: number;
  created_at: string;
}

export type ProfileUser = ReturnType<typeof publicUser> & { hasPassword: boolean; googleLinked: boolean };

export interface ProfileStats {
  coursesEnrolled: number;
  /** Enrolled courses with every topic completed (100%). */
  coursesCompleted: number;
  topicsCompleted: number;
  /** Finished battles (abandoned ones are not counted). */
  battlesPlayed: number;
  battlesWon: number;
  totalActiveSeconds: number;
  currentStreak: number;
  longestStreak: number;
  coins: number;
  rank: RankInfo;
  memberSince: string;
}

function loadUser(ctx: AppContext, userId: number): UserRow {
  const row = ctx.db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as unknown as UserRow | undefined;
  if (!row) throw notFound("Foydalanuvchi topilmadi");
  return row;
}

function profileUser(row: UserRow): ProfileUser {
  return { ...publicUser(row), hasPassword: row.password_hash !== "", googleLinked: row.google_sub !== null };
}

function count(ctx: AppContext, sql: string, userId: number): number {
  const row = ctx.db.prepare(sql).get(userId) as { n: number | null } | undefined;
  return Number(row?.n ?? 0);
}

export function getProfile(ctx: AppContext, userId: number): { user: ProfileUser; stats: ProfileStats } {
  const row = loadUser(ctx, userId);
  const courses = enrolledCoursesWithProgress(ctx.db, userId);
  const today = dayKey(ctx.now());
  const stats: ProfileStats = {
    coursesEnrolled: courses.length,
    coursesCompleted: courses.filter((c) => c.topicCount > 0 && c.completedTopics >= c.topicCount).length,
    topicsCompleted: count(
      ctx,
      "SELECT COUNT(*) AS n FROM topic_progress WHERE user_id = ? AND completed_at IS NOT NULL",
      userId,
    ),
    battlesPlayed: count(ctx, "SELECT COUNT(*) AS n FROM battles WHERE user_id = ? AND status = 'finished'", userId),
    battlesWon: count(
      ctx,
      "SELECT COUNT(*) AS n FROM battles WHERE user_id = ? AND status = 'finished' AND outcome = 'win'",
      userId,
    ),
    totalActiveSeconds: count(ctx, "SELECT SUM(active_seconds) AS n FROM daily_activity WHERE user_id = ?", userId),
    currentStreak: effectiveStreak(row.current_streak, row.last_streak_day, today),
    longestStreak: row.longest_streak,
    coins: row.coins,
    rank: getRank(row.coins),
    memberSince: row.created_at,
  };
  return { user: profileUser(row), stats };
}

export function updateDisplayName(ctx: AppContext, userId: number, displayName: string): ProfileUser {
  const result = ctx.db.prepare("UPDATE users SET display_name = ? WHERE id = ?").run(displayName, userId);
  if (result.changes === 0) throw notFound("Foydalanuvchi topilmadi");
  return profileUser(loadUser(ctx, userId));
}

/**
 * Bump token_version (revoking every token issued so far) and return a fresh token for
 * the calling device. `expectedHash`, when given, makes the bump conditional on the
 * password hash still being what the caller verified (compare-and-swap).
 */
function bumpAndSign(
  ctx: AppContext,
  userId: number,
  set?: { newHash: string; expectedHash: string },
): { token: string; user: ProfileUser } {
  const row = set
    ? (ctx.db
        .prepare(
          `UPDATE users SET password_hash = ?, token_version = token_version + 1
            WHERE id = ? AND password_hash = ? RETURNING token_version`,
        )
        .get(set.newHash, userId, set.expectedHash) as { token_version: number } | undefined)
    : (ctx.db
        .prepare("UPDATE users SET token_version = token_version + 1 WHERE id = ? RETURNING token_version")
        .get(userId) as { token_version: number } | undefined);
  if (!row) {
    if (set) throw conflict("Parol boshqa qurilmada o'zgartirildi, sahifani yangilab qayta urining");
    throw notFound("Foydalanuvchi topilmadi");
  }
  try {
    ctx.bus.emit("session:revoked", { userId, tokenVersion: row.token_version });
  } catch (err) {
    console.error("[profile] session:revoked publish failed:", err);
  }
  return { token: signToken(ctx, userId, row.token_version), user: profileUser(loadUser(ctx, userId)) };
}

/**
 * Change (or, for Google-only accounts, set) the password. Revokes all other sessions and
 * returns a new token for this device.
 */
export async function changePassword(
  ctx: AppContext,
  userId: number,
  input: z.infer<typeof changePasswordSchema>,
): Promise<{ token: string; user: ProfileUser }> {
  const row = loadUser(ctx, userId);
  if (row.password_hash !== "") {
    if (!input.currentPassword) {
      throw badRequest("Joriy parolni kiriting", [{ path: "currentPassword", message: "Joriy parolni kiriting" }]);
    }
    const ok = await bcrypt.compare(input.currentPassword, row.password_hash);
    // 400 (not 401): the session itself is valid, the client must not log out.
    if (!ok) {
      throw new HttpError(400, "INVALID_PASSWORD", "Joriy parol noto'g'ri", [
        { path: "currentPassword", message: "Joriy parol noto'g'ri" },
      ]);
    }
  }
  const newHash = await bcrypt.hash(input.newPassword, 10);
  return bumpAndSign(ctx, userId, { newHash, expectedHash: row.password_hash });
}

/** "Log out of all devices": revoke every token, return a new one for this device. */
export function logoutAll(ctx: AppContext, userId: number): { token: string; user: ProfileUser } {
  return bumpAndSign(ctx, userId);
}
