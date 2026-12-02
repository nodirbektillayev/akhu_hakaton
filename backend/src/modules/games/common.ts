import { randomBytes } from "node:crypto";
import type { AppContext } from "../../context.ts";
import type { Db } from "../../db/index.ts";
import { awardCoins } from "../../lib/coins.ts";
import { HttpError, notFound } from "../../lib/errors.ts";
import { addDays, dayKey } from "../../lib/time.ts";
import type { Rng } from "../battle/bot.ts";

export type GameKind = "memory" | "speed";
export const GAME_KINDS: readonly GameKind[] = ["memory", "speed"];
export type SessionStatus = "active" | "finished" | "expired" | "abandoned";

/** Mini game coins: 1 coin per POINTS_PER_COIN points, at most DAILY_COIN_CAP per user per Tashkent day. */
export const POINTS_PER_COIN = 100;
export const DAILY_COIN_CAP = 15;

export interface SessionRow {
  id: number;
  user_id: number;
  game: GameKind;
  course_id: number;
  status: SessionStatus;
  state_json: string;
  score: number;
  coins_awarded: number;
  day: string;
  started_at: string;
  expires_at: string;
  ended_at: string | null;
  ended_day: string | null;
}

export interface FinishInfo {
  score: number;
  coinsAwarded: number;
  /** Personal best for this game after this play (lifetime). */
  bestScore: number;
  newBest: boolean;
  coinsEarnedToday: number;
  coinsLeftToday: number;
}

// ---------------------------------------------------------------- rng

const rngByCtx = new WeakMap<AppContext, Rng>();

/** Override the mini games RNG (card/question order) for one app context; tests use a seeded RNG. */
export function setGamesRng(ctx: AppContext, rng: Rng): void {
  rngByCtx.set(ctx, rng);
}

export function gamesRng(ctx: AppContext): Rng {
  return rngByCtx.get(ctx) ?? Math.random;
}

/** Unguessable opaque id (card ids): never derived from game state. */
export function opaqueId(): string {
  return randomBytes(6).toString("base64url");
}

// ---------------------------------------------------------------- errors

export const sessionNotFound = () => notFound("O'yin topilmadi");
export const sessionExpired = () =>
  new HttpError(410, "SESSION_EXPIRED", "O'yin vaqti tugagan. Yangi o'yin boshlang");
export const sessionNotActive = () => new HttpError(409, "SESSION_NOT_ACTIVE", "Bu o'yin allaqachon yakunlangan");

// ---------------------------------------------------------------- sessions

/** Mark the user's active sessions of this game whose time ran out as expired (no coins, ever). */
export function expireStale(db: Db, userId: number, game: GameKind, nowIso: string): void {
  db.prepare(
    `UPDATE game_sessions SET status = 'expired', ended_at = expires_at
      WHERE user_id = ? AND game = ? AND status = 'active' AND expires_at <= ?`,
  ).run(userId, game, nowIso);
}

/** Someone else's session (or one of another game) is indistinguishable from a missing one. */
export function loadOwnSession(db: Db, userId: number, game: GameKind, id: number): SessionRow {
  const row = db.prepare("SELECT * FROM game_sessions WHERE id = ?").get(id) as unknown as SessionRow | undefined;
  if (!row || row.user_id !== userId || row.game !== game) throw sessionNotFound();
  return row;
}

/** Abandon the user's active session of this game (if any) and insert a new active one. */
export function insertSession(
  db: Db,
  input: { userId: number; game: GameKind; courseId: number; state: unknown; now: Date; expiresAt: Date },
): number {
  const nowIso = input.now.toISOString();
  db.prepare(
    `UPDATE game_sessions SET status = 'abandoned', ended_at = ?
      WHERE user_id = ? AND game = ? AND status = 'active'`,
  ).run(nowIso, input.userId, input.game);
  return Number(
    db
      .prepare(
        `INSERT INTO game_sessions (user_id, game, course_id, status, state_json, score, day, started_at, expires_at)
         VALUES (?, ?, ?, 'active', ?, 0, ?, ?, ?)`,
      )
      .run(
        input.userId,
        input.game,
        input.courseId,
        JSON.stringify(input.state),
        dayKey(input.now),
        nowIso,
        input.expiresAt.toISOString(),
      ).lastInsertRowid,
  );
}

export function coinsEarnedToday(db: Db, userId: number, day: string): number {
  const row = db
    .prepare(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM coin_transactions WHERE user_id = ? AND day = ? AND reason = 'mini_game'",
    )
    .get(userId, day) as { total: number };
  return Number(row.total);
}

function personalBest(db: Db, userId: number, game: GameKind, excludeId?: number): number | null {
  const row = db
    .prepare(
      `SELECT MAX(score) AS best FROM game_sessions
        WHERE user_id = ? AND game = ? AND status = 'finished' AND id != ?`,
    )
    .get(userId, game, excludeId ?? 0) as { best: number | null };
  return row.best ?? null;
}

/**
 * Finish an active session: store the final score and state, award mini game coins within
 * the daily cap. Call inside tx() with the row loaded in the same transaction.
 */
export function finishSession(
  ctx: AppContext,
  row: SessionRow,
  score: number,
  /** Final server-side state to store; receives the reward info so it can keep the result. */
  buildState: (info: FinishInfo) => unknown,
  now: Date,
): FinishInfo {
  const { db } = ctx;
  const day = dayKey(now);
  const finalScore = Math.max(0, Math.round(score));
  const earnedBefore = coinsEarnedToday(db, row.user_id, day);
  const coinsAwarded = Math.max(0, Math.min(Math.floor(finalScore / POINTS_PER_COIN), DAILY_COIN_CAP - earnedBefore));
  if (coinsAwarded > 0) awardCoins(db, row.user_id, coinsAwarded, "mini_game", now, day);
  const prevBest = personalBest(db, row.user_id, row.game, row.id);
  const earned = earnedBefore + coinsAwarded;
  const info: FinishInfo = {
    score: finalScore,
    coinsAwarded,
    bestScore: Math.max(prevBest ?? 0, finalScore),
    newBest: finalScore > 0 && (prevBest === null || finalScore > prevBest),
    coinsEarnedToday: earned,
    coinsLeftToday: Math.max(0, DAILY_COIN_CAP - earned),
  };
  db.prepare(
    `UPDATE game_sessions SET status = 'finished', state_json = ?, score = ?, coins_awarded = ?, ended_at = ?, ended_day = ?
      WHERE id = ? AND status = 'active'`,
  ).run(JSON.stringify(buildState(info)), finalScore, coinsAwarded, now.toISOString(), day, row.id);
  return info;
}

/** Publish the learning event; call AFTER the finishing transaction committed. Never throws. */
export function emitFinished(ctx: AppContext, userId: number, courseId: number): void {
  try {
    ctx.bus.emit("learning:event", { userId, kind: "mini_game_finished", courseId });
  } catch (err) {
    console.error("[games] learning:event listener failed:", err instanceof Error ? err.message : String(err));
  }
}

// ---------------------------------------------------------------- week

/** Monday..Sunday (Tashkent day keys) of the week containing `day`. */
export function weekRange(day: string): { start: string; end: string } {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  const start = addDays(day, -((dow + 6) % 7));
  return { start, end: addDays(start, 6) };
}

// ---------------------------------------------------------------- summary

export interface GameSummary {
  bestScore: number | null;
  bestToday: number | null;
  weekBest: number | null;
  playsToday: number;
  coinsToday: number;
  /** The user's active (resumable) session of this game, if any. */
  activeSessionId: number | null;
}

export function gameSummary(ctx: AppContext, userId: number, game: GameKind, now: Date): GameSummary {
  const { db } = ctx;
  const nowIso = now.toISOString();
  const day = dayKey(now);
  const week = weekRange(day);
  const row = db
    .prepare(
      `SELECT MAX(score) AS best,
              MAX(CASE WHEN ended_day = ? THEN score END) AS best_today,
              MAX(CASE WHEN ended_day BETWEEN ? AND ? THEN score END) AS week_best,
              SUM(CASE WHEN ended_day = ? THEN 1 ELSE 0 END) AS plays_today,
              SUM(CASE WHEN ended_day = ? THEN coins_awarded ELSE 0 END) AS coins_today
         FROM game_sessions WHERE user_id = ? AND game = ? AND status = 'finished'`,
    )
    .get(day, week.start, week.end, day, day, userId, game) as {
    best: number | null;
    best_today: number | null;
    week_best: number | null;
    plays_today: number | null;
    coins_today: number | null;
  };
  const active = db
    .prepare(
      "SELECT id FROM game_sessions WHERE user_id = ? AND game = ? AND status = 'active' AND expires_at > ?",
    )
    .get(userId, game, nowIso) as { id: number } | undefined;
  return {
    bestScore: row.best ?? null,
    bestToday: row.best_today ?? null,
    weekBest: row.week_best ?? null,
    playsToday: Number(row.plays_today ?? 0),
    coinsToday: Number(row.coins_today ?? 0),
    activeSessionId: active?.id ?? null,
  };
}

// ---------------------------------------------------------------- leaderboard

export interface GameLeaderboardEntry {
  position: number;
  userId: number;
  username: string;
  displayName: string;
  score: number;
}

export interface GameLeaderboard {
  game: GameKind;
  period: "week";
  weekStart: string;
  weekEnd: string;
  entries: GameLeaderboardEntry[];
  /** null when the user has no finished play this week. */
  me: { position: number; score: number } | null;
}

export const LEADERBOARD_SIZE = 10;

/** Top best scores of the current Tashkent week (Monday..Sunday) + the caller's own standing. */
export function weeklyLeaderboard(ctx: AppContext, userId: number, game: GameKind, now: Date): GameLeaderboard {
  const { db } = ctx;
  const week = weekRange(dayKey(now));
  const rows = db
    .prepare(
      `WITH best AS (
         SELECT user_id, MAX(score) AS score FROM game_sessions
          WHERE game = ? AND status = 'finished' AND ended_day BETWEEN ? AND ?
          GROUP BY user_id
       )
       SELECT b.user_id, b.score, u.username, u.display_name,
              RANK() OVER (ORDER BY b.score DESC) AS position
         FROM best b JOIN users u ON u.id = b.user_id
        WHERE b.score > 0
        ORDER BY b.score DESC, b.user_id ASC
        LIMIT ?`,
    )
    .all(game, week.start, week.end, LEADERBOARD_SIZE) as Array<{
    user_id: number;
    score: number;
    username: string;
    display_name: string;
    position: number;
  }>;
  const mine = db
    .prepare(
      `SELECT MAX(score) AS score FROM game_sessions
        WHERE user_id = ? AND game = ? AND status = 'finished' AND ended_day BETWEEN ? AND ?`,
    )
    .get(userId, game, week.start, week.end) as { score: number | null };
  let me: GameLeaderboard["me"] = null;
  if (mine.score !== null && mine.score > 0) {
    const ahead = db
      .prepare(
        `SELECT COUNT(*) AS n FROM (
           SELECT user_id, MAX(score) AS score FROM game_sessions
            WHERE game = ? AND status = 'finished' AND ended_day BETWEEN ? AND ?
            GROUP BY user_id
         ) WHERE score > ?`,
      )
      .get(game, week.start, week.end, mine.score) as { n: number };
    me = { position: Number(ahead.n) + 1, score: mine.score };
  }
  return {
    game,
    period: "week",
    weekStart: week.start,
    weekEnd: week.end,
    entries: rows.map((r) => ({
      position: Number(r.position),
      userId: r.user_id,
      username: r.username,
      displayName: r.display_name,
      score: r.score,
    })),
    me,
  };
}
