import type { AppContext } from "../../context.ts";
import type { Db } from "../../db/index.ts";
import { tx } from "../../db/index.ts";
import { awardCoins } from "../../lib/coins.ts";
import { enrolledCoursesWithProgress } from "../../lib/progress.ts";
import { getRank, type RankInfo } from "../../lib/ranks.ts";
import { addDays, dayKey, dayStartMs, lastDays } from "../../lib/time.ts";
import { onDailyGoalReached } from "../achievements/service.ts";
import { applyStreakFreeze } from "../engagement/streak-freeze.ts";

/** Coins for reaching the daily goal: base 10 + 2 per streak day, capped at 7 days. */
export function dailyGoalReward(streak: number): number {
  return 10 + Math.min(streak, 7) * 2;
}

/**
 * The streak the user actually has today: still alive if the goal was reached
 * today or yesterday (today's goal may still be pending), otherwise broken (0).
 */
export function effectiveStreak(currentStreak: number, lastStreakDay: string | null, today: string): number {
  if (!lastStreakDay) return 0;
  return lastStreakDay === today || lastStreakDay === addDays(today, -1) ? currentStreak : 0;
}

interface UserGameRow {
  id: number;
  username: string;
  display_name: string;
  coins: number;
  current_streak: number;
  longest_streak: number;
  last_streak_day: string | null;
  last_heartbeat_at: string | null;
}

function loadUser(db: Db, userId: number): UserGameRow {
  const row = db
    .prepare(
      `SELECT id, username, display_name, coins, current_streak, longest_streak, last_streak_day, last_heartbeat_at
         FROM users WHERE id = ?`,
    )
    .get(userId) as unknown as UserGameRow | undefined;
  if (!row) throw new Error(`user ${userId} not found`);
  return row;
}

function todayActivity(db: Db, userId: number, day: string): { activeSeconds: number; goalReached: boolean } {
  const row = db
    .prepare("SELECT active_seconds, goal_reached_at FROM daily_activity WHERE user_id = ? AND day = ?")
    .get(userId, day) as { active_seconds: number; goal_reached_at: string | null } | undefined;
  return { activeSeconds: row?.active_seconds ?? 0, goalReached: Boolean(row?.goal_reached_at) };
}

export interface HeartbeatResult {
  creditedSeconds: number;
  todaySeconds: number;
  goalSeconds: number;
  /** Today's goal state. */
  goalReached: boolean;
  /** A daily goal was claimed by this heartbeat (today's, or yesterday's when crossing midnight). */
  justReachedGoal: boolean;
  /** Total coins from goals claimed by this heartbeat. */
  coinsAwarded: number;
  streak: { current: number; longest: number };
  coins: number;
  rank: RankInfo;
}

/**
 * Seconds to credit for a gap between two heartbeats. Clients beat every ~30 s; gaps
 * up to heartbeatMaxGapSeconds tolerate timer jitter / background-tab throttling and
 * are credited up to heartbeatMaxCreditSeconds; longer gaps mean the user was away.
 */
export function creditForGap(gapSeconds: number, maxCredit: number, maxGap: number): number {
  if (!(gapSeconds > 0) || gapSeconds > maxGap) return 0;
  return Math.min(gapSeconds, maxCredit);
}

/**
 * Record a heartbeat. Time is measured on the server only: the credited seconds are the
 * end of the gap since the previous heartbeat (see creditForGap). If that interval
 * crosses Tashkent midnight it is split between the two days, and the daily goal is
 * checked for both.
 */
export function recordHeartbeat(ctx: AppContext, userId: number): HeartbeatResult {
  const { dailyGoalSeconds, heartbeatMaxCreditSeconds, heartbeatMaxGapSeconds } = ctx.config.gamification;
  const now = ctx.now();
  const nowIso = now.toISOString();
  const today = dayKey(now);
  const yesterday = addDays(today, -1);
  const db = ctx.db;

  /** Flip goal_reached_at for `day` if reached; on success update the streak and award coins. */
  function claimGoal(day: string): number {
    // Conditional claim: only the update that flips goal_reached_at from NULL wins,
    // so the reward is granted at most once per user per day.
    const claim = db
      .prepare(
        `UPDATE daily_activity SET goal_reached_at = ?
          WHERE user_id = ? AND day = ? AND goal_reached_at IS NULL AND active_seconds >= ?`,
      )
      .run(nowIso, userId, day, dailyGoalSeconds);
    if (Number(claim.changes) !== 1) return 0;
    const user = loadUser(db, userId);
    const newStreak = user.last_streak_day === addDays(day, -1) ? user.current_streak + 1 : 1;
    db.prepare(
      `UPDATE users SET current_streak = ?, longest_streak = MAX(longest_streak, ?), last_streak_day = ?
        WHERE id = ?`,
    ).run(newStreak, newStreak, day, userId);
    const reward = dailyGoalReward(newStreak);
    awardCoins(db, userId, reward, "daily_goal", now, day);
    onDailyGoalReached(ctx, userId); // achievements: streaks, early bird, ranks
    return reward;
  }

  const addActivity = db.prepare(
    `INSERT INTO daily_activity (user_id, day, active_seconds) VALUES (?, ?, ?)
     ON CONFLICT (user_id, day) DO UPDATE SET active_seconds = active_seconds + excluded.active_seconds`,
  );

  const result = tx(db, () => {
    const before = loadUser(db, userId);

    let credited = 0;
    if (before.last_heartbeat_at) {
      const prev = Date.parse(before.last_heartbeat_at);
      const gap = Number.isFinite(prev) ? Math.floor((now.getTime() - prev) / 1000) : 0;
      credited = creditForGap(gap, heartbeatMaxCreditSeconds, heartbeatMaxGapSeconds);
    }
    db.prepare("UPDATE users SET last_heartbeat_at = ? WHERE id = ?").run(nowIso, userId);

    // The credited interval is [now - credited, now]; the part before today's midnight
    // belongs to yesterday.
    const secondsSinceMidnight = Math.floor((now.getTime() - dayStartMs(today)) / 1000);
    const todayPart = Math.min(credited, secondsSinceMidnight);
    const yesterdayPart = credited - todayPart;

    let coinsAwarded = 0;
    let justReachedGoal = false;
    if (yesterdayPart > 0) {
      addActivity.run(userId, yesterday, yesterdayPart);
      const reward = claimGoal(yesterday);
      if (reward > 0) {
        coinsAwarded += reward;
        justReachedGoal = true;
      }
    }
    // Missed exactly yesterday? An owned streak freeze bridges it (after yesterday's claim).
    applyStreakFreeze(ctx, userId, today);
    addActivity.run(userId, today, todayPart);
    const reward = claimGoal(today);
    if (reward > 0) {
      coinsAwarded += reward;
      justReachedGoal = true;
    }

    const after = loadUser(db, userId);
    const activity = todayActivity(db, userId, today);
    return {
      creditedSeconds: credited,
      todaySeconds: activity.activeSeconds,
      goalSeconds: dailyGoalSeconds,
      goalReached: activity.goalReached,
      justReachedGoal,
      coinsAwarded,
      streak: {
        current: effectiveStreak(after.current_streak, after.last_streak_day, today),
        longest: after.longest_streak,
      },
      coins: after.coins,
      rank: getRank(after.coins),
    };
  });
  // Quests: whole minutes of today's activity crossed by this heartbeat (after commit).
  const todayCredited = Math.min(result.creditedSeconds, Math.floor((now.getTime() - dayStartMs(today)) / 1000));
  const minutes = Math.floor(result.todaySeconds / 60) - Math.floor((result.todaySeconds - todayCredited) / 60);
  if (minutes > 0) ctx.bus.emit("learning:event", { userId, kind: "active_minutes", amount: minutes });
  return result;
}

// ---------------------------------------------------------------- weekly stats

export interface WeeklyStats {
  days: Array<{ day: string; activeSeconds: number; coinsEarned: number }>;
  totals: { activeSeconds: number; coinsEarned: number };
  previousWeek: { activeSeconds: number; coinsEarned: number };
  growthPercent: { activeSeconds: number | null; coinsEarned: number | null };
}

function growth(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

export function weeklyStats(ctx: AppContext, userId: number): WeeklyStats {
  const today = dayKey(ctx.now());
  const thisWeek = lastDays(today, 7);
  const from = addDays(thisWeek[0], -7); // start of previous week
  const db = ctx.db;

  const activity = db
    .prepare("SELECT day, active_seconds FROM daily_activity WHERE user_id = ? AND day >= ? AND day <= ?")
    .all(userId, from, today) as Array<{ day: string; active_seconds: number }>;
  const coins = db
    .prepare(
      // amount > 0: earned only (shop purchases are negative rows, see spendCoins)
      `SELECT day, SUM(amount) AS total FROM coin_transactions
        WHERE user_id = ? AND amount > 0 AND day >= ? AND day <= ? GROUP BY day`,
    )
    .all(userId, from, today) as Array<{ day: string; total: number }>;

  const secondsByDay = new Map(activity.map((r) => [r.day, r.active_seconds]));
  const coinsByDay = new Map(coins.map((r) => [r.day, r.total]));

  const days = thisWeek.map((day) => ({
    day,
    activeSeconds: secondsByDay.get(day) ?? 0,
    coinsEarned: coinsByDay.get(day) ?? 0,
  }));
  const totals = {
    activeSeconds: days.reduce((s, d) => s + d.activeSeconds, 0),
    coinsEarned: days.reduce((s, d) => s + d.coinsEarned, 0),
  };
  const prevDays = lastDays(addDays(thisWeek[0], -1), 7);
  const previousWeek = {
    activeSeconds: prevDays.reduce((s, d) => s + (secondsByDay.get(d) ?? 0), 0),
    coinsEarned: prevDays.reduce((s, d) => s + (coinsByDay.get(d) ?? 0), 0),
  };
  return {
    days,
    totals,
    previousWeek,
    growthPercent: {
      activeSeconds: growth(totals.activeSeconds, previousWeek.activeSeconds),
      coinsEarned: growth(totals.coinsEarned, previousWeek.coinsEarned),
    },
  };
}

// ---------------------------------------------------------------- leaderboard

export interface LeaderboardEntry {
  position: number;
  userId: number;
  username: string;
  displayName: string;
  coins: number;
  rank: { key: RankInfo["key"]; name: string };
}

export interface Leaderboard {
  entries: LeaderboardEntry[];
  me: { position: number; coins: number; rank: RankInfo };
}

export function leaderboard(ctx: AppContext, userId: number, limit: number): Leaderboard {
  const db = ctx.db;
  const rows = db
    .prepare(
      `SELECT id, username, display_name, coins, RANK() OVER (ORDER BY coins DESC) AS position
         FROM users ORDER BY coins DESC, id ASC LIMIT ?`,
    )
    .all(limit) as Array<{ id: number; username: string; display_name: string; coins: number; position: number }>;

  const entries = rows.map((r) => {
    const rank = getRank(r.coins);
    return {
      position: r.position,
      userId: r.id,
      username: r.username,
      displayName: r.display_name,
      coins: r.coins,
      rank: { key: rank.key, name: rank.name },
    };
  });

  const me = db
    .prepare(
      `SELECT u.coins, 1 + (SELECT COUNT(*) FROM users o WHERE o.coins > u.coins) AS position
         FROM users u WHERE u.id = ?`,
    )
    .get(userId) as { coins: number; position: number } | undefined;
  const myCoins = me?.coins ?? 0;
  return {
    entries,
    me: { position: me?.position ?? 0, coins: myCoins, rank: getRank(myCoins) },
  };
}

// ---------------------------------------------------------------- dashboard

export function dashboard(ctx: AppContext, userId: number) {
  const { dailyGoalSeconds } = ctx.config.gamification;
  const today = dayKey(ctx.now());
  const user = loadUser(ctx.db, userId);
  const activity = todayActivity(ctx.db, userId, today);
  const board = leaderboard(ctx, userId, 5);

  return {
    user: {
      id: user.id,
      username: user.username,
      displayName: user.display_name,
      coins: user.coins,
      rank: getRank(user.coins),
    },
    streak: {
      current: effectiveStreak(user.current_streak, user.last_streak_day, today),
      longest: user.longest_streak,
      todaySeconds: activity.activeSeconds,
      goalSeconds: dailyGoalSeconds,
      goalReached: activity.goalReached,
      remainingSeconds: Math.max(0, dailyGoalSeconds - activity.activeSeconds),
    },
    enrolledCourses: enrolledCoursesWithProgress(ctx.db, userId),
    weeklyStats: weeklyStats(ctx, userId),
    leaderboard: { top: board.entries, me: board.me },
  };
}
