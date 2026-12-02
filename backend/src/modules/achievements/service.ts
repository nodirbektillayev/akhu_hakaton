import type { AppContext } from "../../context.ts";
import { tx, type Db } from "../../db/index.ts";
import { awardCoins } from "../../lib/coins.ts";
import { dayKey } from "../../lib/time.ts";
import {
  ACHIEVEMENTS,
  EARLY_BIRD_HOUR,
  PERFECT_BATTLE_MIN_QUESTIONS,
  RANK_ACHIEVEMENTS,
  STREAK_ACHIEVEMENTS,
  getAchievementDef,
  type AchievementCode,
  type AchievementTier,
} from "./definitions.ts";

/*
 * Achievements + notifications.
 *
 * Unlocking is state based: each hook re-checks the conditions of the achievements its
 * event can affect against the database (inside the caller's transaction, so it sees the
 * change that just happened) and unlocks what is satisfied and not yet unlocked. The
 * (user_id, code) primary key makes every unlock, and therefore its coins, happen once.
 *
 * Hooks never break the event that triggered them: their work runs in a SAVEPOINT when
 * the caller already holds a transaction (tx() is not reentrant), or in its own tx()
 * otherwise, and a failure is rolled back and logged instead of propagated.
 */

// ---------------------------------------------------------------- enable switch

const enabledOverride = new WeakMap<AppContext, boolean>();

/**
 * Achievements are on by default, except under NODE_ENV=test: the older test suites
 * assert exact coin totals that achievement rewards would change. Achievement tests
 * turn them on with setAchievementsEnabled(ctx, true).
 */
export function achievementsEnabled(ctx: AppContext): boolean {
  return enabledOverride.get(ctx) ?? ctx.config.env !== "test";
}

export function setAchievementsEnabled(ctx: AppContext, enabled: boolean): void {
  enabledOverride.set(ctx, enabled);
}

// ---------------------------------------------------------------- transactions

let savepointSeq = 0;

/** Run fn atomically: a SAVEPOINT inside an open transaction, else its own tx(). */
function atomic<T>(db: Db, fn: () => T): T {
  if (!db.isTransaction) return tx(db, fn);
  const name = `ach_${++savepointSeq}`;
  db.exec(`SAVEPOINT ${name}`);
  try {
    const result = fn();
    db.exec(`RELEASE ${name}`);
    return result;
  } catch (err) {
    try {
      db.exec(`ROLLBACK TO ${name}`);
      db.exec(`RELEASE ${name}`);
    } catch (rollbackErr) {
      console.error("[achievements] savepoint rollback failed:", rollbackErr);
    }
    throw err;
  }
}

// ---------------------------------------------------------------- notifications

export interface NotificationDto {
  id: number;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  createdAt: string;
  readAt: string | null;
}

interface NotificationRow {
  id: number;
  user_id: number;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  created_at: string;
  read_at: string | null;
}

const toNotificationDto = (r: NotificationRow): NotificationDto => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  body: r.body,
  link: r.link,
  createdAt: r.created_at,
  readAt: r.read_at,
});

/**
 * Publish "notification:new" once the surrounding transaction has finished. Everything
 * inside a tx() is synchronous, so a microtask runs after its COMMIT/ROLLBACK; the row is
 * re-read so a rolled-back notification is never pushed.
 */
function publishAfterCommit(ctx: AppContext, n: NotificationDto, userId: number): void {
  queueMicrotask(() => {
    try {
      const row = ctx.db
        .prepare("SELECT * FROM notifications WHERE id = ? AND user_id = ?")
        .get(n.id, userId) as unknown as NotificationRow | undefined;
      if (!row || row.title !== n.title || row.created_at !== n.createdAt) return;
      ctx.bus.emit("notification:new", { userId, notification: toNotificationDto(row) });
    } catch (err) {
      console.error("[achievements] notification publish failed:", err);
    }
  });
}

export interface NewNotification {
  kind: string;
  title: string;
  body?: string;
  link?: string | null;
}

/** Store a notification for a user and push it to their sockets after commit. */
export function createNotification(ctx: AppContext, userId: number, input: NewNotification): NotificationDto {
  const nowIso = ctx.now().toISOString();
  const res = ctx.db
    .prepare(
      "INSERT INTO notifications (user_id, kind, title, body, link, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .run(userId, input.kind, input.title, input.body ?? "", input.link ?? null, nowIso);
  const dto: NotificationDto = {
    id: Number(res.lastInsertRowid),
    kind: input.kind,
    title: input.title,
    body: input.body ?? "",
    link: input.link ?? null,
    createdAt: nowIso,
    readAt: null,
  };
  publishAfterCommit(ctx, dto, userId);
  return dto;
}

function unreadCount(db: Db, userId: number): number {
  return (
    db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL").get(userId) as {
      n: number;
    }
  ).n;
}

/** Newest first. `before` is an exclusive id cursor. */
export function listNotifications(
  ctx: AppContext,
  userId: number,
  opts: { limit: number; before?: number },
): { notifications: NotificationDto[]; unreadCount: number; hasMore: boolean } {
  const params: number[] = [userId];
  let where = "user_id = ?";
  if (opts.before !== undefined) {
    where += " AND id < ?";
    params.push(opts.before);
  }
  params.push(opts.limit + 1);
  const rows = ctx.db
    .prepare(`SELECT * FROM notifications WHERE ${where} ORDER BY id DESC LIMIT ?`)
    .all(...params) as unknown as NotificationRow[];
  return {
    notifications: rows.slice(0, opts.limit).map(toNotificationDto),
    unreadCount: unreadCount(ctx.db, userId),
    hasMore: rows.length > opts.limit,
  };
}

/** Mark the given notifications (or all, when ids is omitted) as read. Only own rows. */
export function markNotificationsRead(ctx: AppContext, userId: number, ids?: number[]): { unreadCount: number } {
  const nowIso = ctx.now().toISOString();
  if (ids === undefined) {
    ctx.db
      .prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL")
      .run(nowIso, userId);
  } else if (ids.length > 0) {
    const unique = [...new Set(ids)];
    const placeholders = unique.map(() => "?").join(", ");
    ctx.db
      .prepare(
        `UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND id IN (${placeholders})`,
      )
      .run(nowIso, userId, ...unique);
  }
  return { unreadCount: unreadCount(ctx.db, userId) };
}

// ---------------------------------------------------------------- unlocking

function unlockedCodes(db: Db, userId: number): Set<string> {
  const rows = db.prepare("SELECT code FROM user_achievements WHERE user_id = ?").all(userId) as Array<{
    code: string;
  }>;
  return new Set(rows.map((r) => r.code));
}

function userCoins(db: Db, userId: number): number {
  const row = db.prepare("SELECT coins FROM users WHERE id = ?").get(userId) as { coins: number } | undefined;
  return row?.coins ?? 0;
}

/** Unlock rank achievements whose coin threshold the user has crossed. */
function unlockRanks(ctx: AppContext, userId: number): void {
  const coins = userCoins(ctx.db, userId);
  const have = unlockedCodes(ctx.db, userId);
  for (const r of RANK_ACHIEVEMENTS) {
    if (coins >= r.minCoins && !have.has(r.code)) unlockAchievement(ctx, userId, r.code);
  }
}

/**
 * Unlock an achievement for a user: idempotent. On the first unlock it pays the coin
 * reward, stores a notification (pushed as "notification:new" after commit) and re-checks
 * the rank achievements, since the reward may have crossed a threshold (bounded: each
 * code unlocks at most once). Returns the notification, or null when nothing happened.
 */
export function unlockAchievement(ctx: AppContext, userId: number, code: AchievementCode): NotificationDto | null {
  if (!achievementsEnabled(ctx)) return null;
  const def = getAchievementDef(code);
  if (!def) throw new Error(`unknown achievement ${code}`);
  return atomic(ctx.db, () => {
    const now = ctx.now();
    const inserted = ctx.db
      .prepare("INSERT OR IGNORE INTO user_achievements (user_id, code, unlocked_at) VALUES (?, ?, ?)")
      .run(userId, code, now.toISOString());
    if (Number(inserted.changes) !== 1) return null;
    awardCoins(ctx.db, userId, def.reward, "achievement", now);
    const notification = createNotification(ctx, userId, {
      kind: "achievement",
      title: `Yangi yutuq: ${def.title}`,
      body: `${def.description}. +${def.reward} coin`,
      link: "/achievements",
    });
    unlockRanks(ctx, userId);
    return notification;
  });
}

// ---------------------------------------------------------------- conditions

interface Progress {
  current: number;
  target: number;
}

/** Lazily computed facts about one user, read from the current DB state. */
function userFacts(db: Db, userId: number) {
  const cache = new Map<string, unknown>();
  const memo = <T>(key: string, fn: () => T): T => {
    if (!cache.has(key)) cache.set(key, fn());
    return cache.get(key) as T;
  };
  return {
    coins: () => memo("coins", () => userCoins(db, userId)),
    longestStreak: () =>
      memo("streak", () => {
        const row = db.prepare("SELECT longest_streak, current_streak FROM users WHERE id = ?").get(userId) as
          | { longest_streak: number; current_streak: number }
          | undefined;
        return Math.max(row?.longest_streak ?? 0, row?.current_streak ?? 0);
      }),
    completedTopics: () =>
      memo("topics", () => {
        const row = db
          .prepare("SELECT COUNT(*) AS n FROM topic_progress WHERE user_id = ? AND completed_at IS NOT NULL")
          .get(userId) as { n: number };
        return row.n;
      }),
    /** The most-completed course among those the user has completed topics in. */
    bestCourse: () =>
      memo("course", (): Progress => {
        const rows = db
          .prepare(
            `SELECT (SELECT COUNT(*) FROM topics t WHERE t.course_id = c.id) AS total,
                    (SELECT COUNT(*) FROM topic_progress tp JOIN topics t ON t.id = tp.topic_id
                      WHERE t.course_id = c.id AND tp.user_id = ? AND tp.completed_at IS NOT NULL) AS done
               FROM courses c
              WHERE c.id IN (SELECT t.course_id FROM topic_progress tp JOIN topics t ON t.id = tp.topic_id
                              WHERE tp.user_id = ? AND tp.completed_at IS NOT NULL)`,
          )
          .all(userId, userId) as Array<{ total: number; done: number }>;
        let best: Progress = { current: 0, target: 1 };
        for (const r of rows) {
          if (r.total > 0 && r.done / r.total > best.current / best.target) best = { current: r.done, target: r.total };
        }
        return best;
      }),
    messages: () =>
      memo("messages", () => {
        const row = db.prepare("SELECT COUNT(*) AS n FROM messages WHERE user_id = ?").get(userId) as { n: number };
        return row.n;
      }),
    wins: () =>
      memo("wins", () => {
        const row = db
          .prepare(
            "SELECT COUNT(*) AS n, COALESCE(SUM(difficulty = 'hard'), 0) AS hard FROM battle_wins WHERE user_id = ?",
          )
          .get(userId) as { n: number; hard: number };
        return { all: row.n, hard: row.hard };
      }),
    perfectBattle: () =>
      memo("perfect", () =>
        Boolean(
          db
            .prepare(
              `SELECT 1 FROM battles
                WHERE user_id = ? AND status = 'finished' AND result_json IS NOT NULL
                  AND json_extract(result_json, '$.total') >= ?
                  AND json_extract(result_json, '$.correctCount') = json_extract(result_json, '$.total')
                LIMIT 1`,
            )
            .get(userId, PERFECT_BATTLE_MIN_QUESTIONS),
        ),
      ),
    /** Some daily goal was reached before EARLY_BIRD_HOUR on its own Tashkent day. */
    earlyBird: () =>
      memo("early", () => {
        const rows = db
          .prepare("SELECT day, goal_reached_at FROM daily_activity WHERE user_id = ? AND goal_reached_at IS NOT NULL")
          .all(userId) as Array<{ day: string; goal_reached_at: string }>;
        return rows.some((r) => isEarlyBird(r.day, r.goal_reached_at));
      }),
  };
}

/** True when `reachedAtIso` falls on Tashkent day `day` before EARLY_BIRD_HOUR:00. */
export function isEarlyBird(day: string, reachedAtIso: string): boolean {
  const at = new Date(reachedAtIso);
  if (Number.isNaN(at.getTime()) || dayKey(at) !== day) return false;
  const tashkentHour = new Date(at.getTime() + 5 * 60 * 60 * 1000).getUTCHours();
  return tashkentHour < EARLY_BIRD_HOUR;
}

type Facts = ReturnType<typeof userFacts>;

interface Condition {
  met: (f: Facts) => boolean;
  /** Progress for locked cards; omitted for one-off achievements. */
  progress?: (f: Facts) => Progress;
}

const count = (n: number, target: number): Progress => ({ current: Math.min(n, target), target });

const CONDITIONS: Record<AchievementCode, Condition> = {
  first_battle_win: { met: (f) => f.wins().all > 0, progress: (f) => count(f.wins().all, 1) },
  battle_master: { met: (f) => f.wins().hard > 0, progress: (f) => count(f.wins().hard, 1) },
  perfect_battle: { met: (f) => f.perfectBattle() },
  first_topic: { met: (f) => f.completedTopics() > 0, progress: (f) => count(f.completedTopics(), 1) },
  course_complete: {
    met: (f) => {
      const b = f.bestCourse();
      return b.current > 0 && b.current >= b.target;
    },
    progress: (f) => f.bestCourse(),
  },
  first_message: { met: (f) => f.messages() > 0, progress: (f) => count(f.messages(), 1) },
  early_bird: { met: (f) => f.earlyBird() },
  ...(Object.fromEntries(
    STREAK_ACHIEVEMENTS.map((s) => [
      s.code,
      { met: (f: Facts) => f.longestStreak() >= s.days, progress: (f: Facts) => count(f.longestStreak(), s.days) },
    ]),
  ) as Record<string, Condition>),
  ...(Object.fromEntries(
    RANK_ACHIEVEMENTS.map((r) => [
      r.code,
      { met: (f: Facts) => f.coins() >= r.minCoins, progress: (f: Facts) => count(f.coins(), r.minCoins) },
    ]),
  ) as Record<string, Condition>),
} as Record<AchievementCode, Condition>;

const RANK_CODES = RANK_ACHIEVEMENTS.map((r) => r.code);
const STREAK_CODES = STREAK_ACHIEVEMENTS.map((s) => s.code);
const ALL_CODES = ACHIEVEMENTS.map((a) => a.code);

/** Unlock every achievement in `codes` whose condition holds now, then the rank ones. */
function evaluate(ctx: AppContext, userId: number, codes: readonly AchievementCode[]): void {
  const have = unlockedCodes(ctx.db, userId);
  const facts = userFacts(ctx.db, userId);
  for (const code of codes) {
    if (have.has(code)) continue;
    if (CONDITIONS[code].met(facts)) unlockAchievement(ctx, userId, code);
  }
  unlockRanks(ctx, userId);
}

/** Hook runner: no-op when disabled; failures are rolled back and logged, never thrown. */
function runHook(ctx: AppContext, userId: number, codes: readonly AchievementCode[]): void {
  if (!achievementsEnabled(ctx)) return;
  try {
    atomic(ctx.db, () => evaluate(ctx, userId, codes));
  } catch (err) {
    console.error("[achievements] hook failed:", err);
  }
}

// ---------------------------------------------------------------- event hooks

/** A battle finished (call inside the battle's transaction, after it is stored). */
export function onBattleFinished(ctx: AppContext, userId: number): void {
  runHook(ctx, userId, ["first_battle_win", "battle_master", "perfect_battle", "first_topic", "course_complete"]);
}

/** A daily goal was claimed and the streak updated (call inside the heartbeat transaction). */
export function onDailyGoalReached(ctx: AppContext, userId: number): void {
  runHook(ctx, userId, [...STREAK_CODES, "early_bird"]);
}

/** A community message was created. */
export function onMessageCreated(ctx: AppContext, userId: number): void {
  runHook(ctx, userId, ["first_message"]);
}

/** Coins were credited outside the hooks above: re-check the rank achievements. */
export function onCoinsChanged(ctx: AppContext, userId: number): void {
  runHook(ctx, userId, RANK_CODES);
}

/** Re-check everything (backfill for activity from before achievements existed). */
export function syncAchievements(ctx: AppContext, userId: number): void {
  runHook(ctx, userId, ALL_CODES);
}

// ---------------------------------------------------------------- listing

export interface AchievementDto {
  code: AchievementCode;
  title: string;
  description: string;
  icon: string;
  reward: number;
  tier: AchievementTier;
  unlocked: boolean;
  unlockedAt: string | null;
  progress?: Progress;
}

export function listAchievements(
  ctx: AppContext,
  userId: number,
): { achievements: AchievementDto[]; unlockedCount: number; total: number } {
  syncAchievements(ctx, userId);
  const rows = ctx.db
    .prepare("SELECT code, unlocked_at FROM user_achievements WHERE user_id = ?")
    .all(userId) as Array<{ code: string; unlocked_at: string }>;
  const unlockedAt = new Map(rows.map((r) => [r.code, r.unlocked_at]));
  const facts = userFacts(ctx.db, userId);
  const achievements = ACHIEVEMENTS.map((a): AchievementDto => {
    const at = unlockedAt.get(a.code) ?? null;
    const progressFn = CONDITIONS[a.code].progress;
    let progress: Progress | undefined;
    if (progressFn) {
      const p = progressFn(facts);
      progress = at ? { current: p.target, target: p.target } : p;
    }
    return { ...a, unlocked: at !== null, unlockedAt: at, ...(progress ? { progress } : {}) };
  });
  return {
    achievements,
    unlockedCount: achievements.filter((a) => a.unlocked).length,
    total: achievements.length,
  };
}
