import type { AppContext } from "../../context.ts";
import type { Db } from "../../db/index.ts";
import { addDays, dayKey, dayStartMs } from "../../lib/time.ts";
import { createNotification } from "../achievements/service.ts";
import { atomic } from "./atomic.ts";
import { FRAME_IDS } from "./shop.ts";

/*
 * Weekly league: Tashkent week Monday..Sunday, ranked by coins EARNED that week (positive
 * coin_transactions only, so shop spending never moves anyone down). Ties go to whoever
 * reached the total first (earlier last earning).
 *
 * Week end is processed lazily: the first league request of a new week finalizes the
 * previous week once (league_weeks PK) and gives its top PODIUM_SIZE an award row + a
 * notification. Finalization waits until the heartbeat grace window after Monday 00:00
 * has passed, because a heartbeat crossing midnight may still credit Sunday's goal.
 */

export const PODIUM_SIZE = 3;
export const PROMOTION_SIZE = 10;
const DEFAULT_LIMIT = 30;

/** Monday (YYYY-MM-DD) of the Tashkent week containing `day`. */
export function weekStart(day: string): string {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(day, -((dow + 6) % 7));
}

export type LeagueZone = "podium" | "promotion" | null;

export function zoneFor(position: number | null): LeagueZone {
  if (position === null) return null;
  if (position <= PODIUM_SIZE) return "podium";
  if (position <= PROMOTION_SIZE) return "promotion";
  return null;
}

interface StandingRow {
  user_id: number;
  earned: number;
  position: number;
  username: string;
  display_name: string;
  equipped_frame: string | null;
}

const STANDINGS_CTE = `
  WITH totals AS (
    SELECT user_id, SUM(amount) AS earned, MAX(id) AS last_id
      FROM coin_transactions
     WHERE amount > 0 AND day >= ? AND day <= ?
     GROUP BY user_id
  ),
  ranked AS (
    SELECT user_id, earned, ROW_NUMBER() OVER (ORDER BY earned DESC, last_id ASC) AS position FROM totals
  )`;

/** Top `limit` of the week plus `includeUserId`'s own row (if they earned anything). */
function standings(db: Db, week: string, limit: number, includeUserId = 0): StandingRow[] {
  return db
    .prepare(
      `${STANDINGS_CTE}
       SELECT r.user_id, r.earned, r.position, u.username, u.display_name, u.equipped_frame
         FROM ranked r JOIN users u ON u.id = r.user_id
        WHERE r.position <= ? OR r.user_id = ?
        ORDER BY r.position`,
    )
    .all(week, addDays(week, 6), limit, includeUserId) as unknown as StandingRow[];
}

function participants(db: Db, week: string): number {
  return (
    db
      .prepare(`${STANDINGS_CTE} SELECT COUNT(*) AS n FROM ranked`)
      .get(week, addDays(week, 6)) as { n: number }
  ).n;
}

/**
 * Finalize `week` once: award its podium. Idempotent (league_weeks PK). Returns true when
 * this call did the finalization.
 */
export function finalizeWeek(ctx: AppContext, week: string): boolean {
  return atomic(ctx.db, () => {
    const nowIso = ctx.now().toISOString();
    const res = ctx.db.prepare("INSERT OR IGNORE INTO league_weeks (week, finalized_at) VALUES (?, ?)").run(week, nowIso);
    if (Number(res.changes) !== 1) return false;
    const podium = standings(ctx.db, week, PODIUM_SIZE).filter((r) => r.position <= PODIUM_SIZE);
    const insert = ctx.db.prepare(
      "INSERT OR IGNORE INTO league_awards (week, user_id, position, coins, awarded_at) VALUES (?, ?, ?, ?, ?)",
    );
    for (const r of podium) {
      insert.run(week, r.user_id, r.position, r.earned, nowIso);
      createNotification(ctx, r.user_id, {
        kind: "league",
        title: `Haftalik liga: ${r.position}-o'rin!`,
        body: `${r.earned} coin bilan haftani ${r.position}-o'rinda yakunladingiz. Tabriklaymiz!`,
        link: "/quests",
      });
    }
    return true;
  });
}

/** How far back unfinalized weeks are caught up (a quiet stretch with no league views). */
export const LEAGUE_CATCH_UP_WEEKS = 12;

/**
 * Finalize every past week that is due (lazy week-end processing). Not only the previous
 * week: if nobody opened the league for a whole week, older weeks with coin activity are
 * caught up too (up to LEAGUE_CATCH_UP_WEEKS back), oldest first. Each is idempotent.
 */
export function finalizeDueWeeks(ctx: AppContext): void {
  const now = ctx.now();
  const current = weekStart(dayKey(now));
  const graceMs = ctx.config.gamification.heartbeatMaxGapSeconds * 1000;
  const previousDue = now.getTime() - dayStartMs(current) >= graceMs;
  const oldest = addDays(current, -7 * LEAGUE_CATCH_UP_WEEKS);
  const days = ctx.db
    .prepare(
      `SELECT DISTINCT day FROM coin_transactions
        WHERE amount > 0 AND day >= ? AND day < ? ORDER BY day`,
    )
    .all(oldest, current) as Array<{ day: string }>;
  const weeks = [...new Set(days.map((d) => weekStart(d.day)))];
  const done = ctx.db.prepare("SELECT 1 FROM league_weeks WHERE week = ?");
  const previous = addDays(current, -7);
  for (const week of weeks) {
    if (week === previous && !previousDue) continue;
    if (done.get(week)) continue;
    finalizeWeek(ctx, week);
  }
}

export interface LeagueEntry {
  position: number;
  userId: number;
  username: string;
  displayName: string;
  frame: string | null;
  coins: number;
  zone: LeagueZone;
  isMe: boolean;
}

export interface LeagueView {
  week: { start: string; end: string; endsAt: string; daysLeft: number };
  zones: { podium: number; promotion: number };
  participants: number;
  entries: LeagueEntry[];
  me: { position: number | null; coins: number; zone: LeagueZone };
  badges: Array<{ week: string; position: number; coins: number }>;
  lastWeek: { week: string; position: number | null; coins: number; finalized: boolean };
}

export function currentLeague(ctx: AppContext, userId: number, limit = DEFAULT_LIMIT): LeagueView {
  finalizeDueWeeks(ctx);
  const db = ctx.db;
  const today = dayKey(ctx.now());
  const week = weekStart(today);
  const rows = standings(db, week, limit, userId);
  const toEntry = (r: StandingRow): LeagueEntry => ({
    position: r.position,
    userId: r.user_id,
    username: r.username,
    displayName: r.display_name,
    frame: r.equipped_frame && FRAME_IDS.includes(r.equipped_frame) ? r.equipped_frame : null,
    coins: r.earned,
    zone: zoneFor(r.position),
    isMe: r.user_id === userId,
  });
  const entries = rows.filter((r) => r.position <= limit).map(toEntry);
  const mine = rows.find((r) => r.user_id === userId);

  const prev = addDays(week, -7);
  const prevMine = standings(db, prev, 0, userId).find((r) => r.user_id === userId);
  const badges = db
    .prepare("SELECT week, position, coins FROM league_awards WHERE user_id = ? ORDER BY week DESC LIMIT 20")
    .all(userId) as Array<{ week: string; position: number; coins: number }>;

  return {
    week: {
      start: week,
      end: addDays(week, 6),
      endsAt: new Date(dayStartMs(addDays(week, 7))).toISOString(),
      daysLeft: 7 - ((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7),
    },
    zones: { podium: PODIUM_SIZE, promotion: PROMOTION_SIZE },
    participants: participants(db, week),
    entries,
    me: { position: mine?.position ?? null, coins: mine?.earned ?? 0, zone: zoneFor(mine?.position ?? null) },
    badges,
    lastWeek: {
      week: prev,
      position: prevMine?.position ?? null,
      coins: prevMine?.earned ?? 0,
      finalized: Boolean(db.prepare("SELECT 1 FROM league_weeks WHERE week = ?").get(prev)),
    },
  };
}
