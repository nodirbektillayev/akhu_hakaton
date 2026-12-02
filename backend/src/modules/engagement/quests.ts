import type { AppContext, LearningEvent, LearningEventKind } from "../../context.ts";
import type { Db } from "../../db/index.ts";
import { awardCoins, coinBalance } from "../../lib/coins.ts";
import { HttpError, notFound } from "../../lib/errors.ts";
import { addDays, dayKey, dayStartMs } from "../../lib/time.ts";
import { getRank, type RankInfo } from "../../lib/ranks.ts";
import { createNotification, onCoinsChanged } from "../achievements/service.ts";
import { atomic } from "./atomic.ts";

/*
 * Daily quests.
 *
 * Every Tashkent day each user gets QUESTS_PER_DAY quests, one per difficulty tier, picked
 * deterministically from QUEST_TEMPLATES (seeded by userId + day) among the templates the
 * user can actually do (no course enrolled -> no video/battle/chat/duel/live quests).
 * They are generated lazily (first read or first learning event of the day).
 *
 * Progress comes from two sources:
 * - "event" quests count bus "learning:event" payloads (listener attached once per ctx);
 * - "state" quests (reading minutes, enrolling) are recomputed from the database
 *   (daily_activity / enrollments) whenever quests are read, claimed or an event arrives,
 *   so they can never drift.
 * Rewards are claimed explicitly; claimed_at flips once (conditional UPDATE). When all
 * quests of the day are claimed a bonus chest pays CHEST_COINS once (quest_chests PK).
 */

export type QuestTier = "easy" | "medium" | "hard";
type Need = "enrolled" | "course_available" | null;
type QuestSource = { event: LearningEventKind } | { state: "minutes" | "enroll" };

export interface QuestTemplate {
  code: string;
  title: string;
  description: string;
  /** lucide-react icon name hint for the client. */
  icon: string;
  tier: QuestTier;
  /** At most one quest per family per day (no "5 min" + "30 min" reading pair). */
  family: string;
  target: number;
  source: QuestSource;
  needs: Need;
}

export const TIER_REWARD: Record<QuestTier, number> = { easy: 5, medium: 10, hard: 15 };
export const CHEST_COINS = 10;
export const QUESTS_PER_DAY = 3;

const ev = (event: LearningEventKind): QuestSource => ({ event });

export const QUEST_TEMPLATES: readonly QuestTemplate[] = [
  // easy
  { code: "read_5", title: "5 daqiqa o'qing", description: "Platformada 5 daqiqa faol o'qing", icon: "clock", tier: "easy", family: "read", target: 5, source: { state: "minutes" }, needs: null },
  { code: "watch_1", title: "1 ta video ko'ring", description: "Istalgan mavzu videosini oxirigacha ko'ring", icon: "play", tier: "easy", family: "video", target: 1, source: ev("video_watched"), needs: "enrolled" },
  { code: "message_1", title: "Hamjamiyatda 1 ta xabar yozing", description: "Kurs kanalida savol bering yoki yordam bering", icon: "message-circle", tier: "easy", family: "chat", target: 1, source: ev("message_sent"), needs: "enrolled" },
  { code: "live_1", title: "Jonli xonaga qo'shiling", description: "Kursdoshlar bilan jonli xonaga kiring", icon: "radio", tier: "easy", family: "live", target: 1, source: ev("live_room_joined"), needs: "enrolled" },
  { code: "enroll_1", title: "Yangi kursga yoziling", description: "Katalogdan o'zingizga yoqqan kursni tanlang", icon: "book-plus", tier: "easy", family: "enroll", target: 1, source: { state: "enroll" }, needs: "course_available" },
  // medium
  { code: "read_15", title: "15 daqiqa o'qing", description: "Bugun jami 15 daqiqa faol o'qing", icon: "clock", tier: "medium", family: "read", target: 15, source: { state: "minutes" }, needs: null },
  { code: "watch_2", title: "2 ta video ko'ring", description: "Ikki xil mavzu videosini ko'ring", icon: "play", tier: "medium", family: "video", target: 2, source: ev("video_watched"), needs: "enrolled" },
  { code: "battle_1", title: "Battle o'ynang", description: "Botga qarshi bitta Battle'ni yakunlang", icon: "swords", tier: "medium", family: "battle", target: 1, source: ev("battle_finished"), needs: "enrolled" },
  { code: "duel_1", title: "Duelda qatnashing", description: "Boshqa o'quvchi bilan duel o'ynang", icon: "zap", tier: "medium", family: "duel", target: 1, source: ev("duel_finished"), needs: "enrolled" },
  { code: "game_1", title: "Mini o'yin o'ynang", description: "Bitta mini o'yinni oxirigacha o'ynang", icon: "gamepad-2", tier: "medium", family: "game", target: 1, source: ev("mini_game_finished"), needs: null },
  { code: "message_3", title: "Hamjamiyatda 3 ta xabar yozing", description: "Kurs kanalida suhbatda qatnashing", icon: "message-circle", tier: "medium", family: "chat", target: 3, source: ev("message_sent"), needs: "enrolled" },
  // hard
  { code: "read_30", title: "30 daqiqa o'qing", description: "Bugun jami 30 daqiqa faol o'qing", icon: "clock", tier: "hard", family: "read", target: 30, source: { state: "minutes" }, needs: null },
  { code: "battle_win", title: "Battle'da g'alaba qozoning", description: "Botni Battle'da yuting", icon: "trophy", tier: "hard", family: "battle", target: 1, source: ev("battle_won"), needs: "enrolled" },
  { code: "duel_win", title: "Duelda g'alaba qozoning", description: "Duelda raqibingizni yuting", icon: "zap", tier: "hard", family: "duel", target: 1, source: ev("duel_won"), needs: "enrolled" },
  { code: "game_3", title: "3 ta mini o'yin o'ynang", description: "Uchta mini o'yinni yakunlang", icon: "gamepad-2", tier: "hard", family: "game", target: 3, source: ev("mini_game_finished"), needs: null },
];

const TEMPLATE_BY_CODE = new Map(QUEST_TEMPLATES.map((t) => [t.code, t]));
const TIER_ORDER: readonly QuestTier[] = ["hard", "medium", "easy"]; // most constrained first
const DISPLAY_ORDER: Record<QuestTier, number> = { easy: 0, medium: 1, hard: 2 };

// ---------------------------------------------------------------- deterministic pick

function hashSeed(s: string): number {
  let h = 0x811c9dc5; // FNV-1a
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Capabilities {
  enrolled: boolean;
  courseAvailable: boolean;
}

function allowed(t: QuestTemplate, cap: Capabilities): boolean {
  if (t.needs === "enrolled") return cap.enrolled;
  if (t.needs === "course_available") return cap.courseAvailable;
  return true;
}

/** Pure: the templates for (userId, day), one per tier, distinct families when possible. */
export function pickQuests(userId: number, day: string, cap: Capabilities): QuestTemplate[] {
  const rng = mulberry32(hashSeed(`${userId}:${day}`));
  const usedFamilies = new Set<string>();
  const usedCodes = new Set<string>();
  const picked: QuestTemplate[] = [];
  for (const tier of TIER_ORDER) {
    const inTier = QUEST_TEMPLATES.filter((t) => t.tier === tier && allowed(t, cap) && !usedCodes.has(t.code));
    const fresh = inTier.filter((t) => !usedFamilies.has(t.family));
    const pool = fresh.length > 0 ? fresh : inTier;
    const r = rng(); // always consume, so one tier's pool never shifts another's pick
    if (pool.length === 0) continue;
    const t = pool[Math.floor(r * pool.length)];
    picked.push(t);
    usedFamilies.add(t.family);
    usedCodes.add(t.code);
  }
  return picked.sort((a, b) => DISPLAY_ORDER[a.tier] - DISPLAY_ORDER[b.tier]);
}

function capabilities(db: Db, userId: number): Capabilities {
  const enrolled = Boolean(db.prepare("SELECT 1 FROM enrollments WHERE user_id = ? LIMIT 1").get(userId));
  // A published course the user is not enrolled in yet (migration 008: courses.published).
  const courseAvailable = Boolean(
    db
      .prepare(
        `SELECT 1 FROM courses c WHERE c.published = 1
            AND NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.user_id = ? AND e.course_id = c.id) LIMIT 1`,
      )
      .get(userId),
  );
  return { enrolled, courseAvailable };
}

// ---------------------------------------------------------------- storage

interface QuestRow {
  id: number;
  user_id: number;
  day: string;
  slot: number;
  code: string;
  target: number;
  reward: number;
  progress: number;
  completed_at: string | null;
  claimed_at: string | null;
}

function questRows(db: Db, userId: number, day: string): QuestRow[] {
  return db
    .prepare("SELECT * FROM user_quests WHERE user_id = ? AND day = ? ORDER BY slot")
    .all(userId, day) as unknown as QuestRow[];
}

/** Generate the day's quests if missing (idempotent). Call inside a transaction. */
function ensureQuests(ctx: AppContext, userId: number, day: string): void {
  const db = ctx.db;
  const existing = db.prepare("SELECT COUNT(*) AS n FROM user_quests WHERE user_id = ? AND day = ?").get(userId, day) as {
    n: number;
  };
  if (existing.n > 0) return;
  const templates = pickQuests(userId, day, capabilities(db, userId));
  const insert = db.prepare(
    `INSERT OR IGNORE INTO user_quests (user_id, day, slot, code, target, reward, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const nowIso = ctx.now().toISOString();
  templates.forEach((t, slot) => insert.run(userId, day, slot, t.code, t.target, TIER_REWARD[t.tier], nowIso));
}

/** Mark rows that just reached their target as completed and notify once. */
function completeReached(ctx: AppContext, userId: number, day: string): void {
  const nowIso = ctx.now().toISOString();
  const rows = ctx.db
    .prepare(
      "SELECT * FROM user_quests WHERE user_id = ? AND day = ? AND completed_at IS NULL AND progress >= target",
    )
    .all(userId, day) as unknown as QuestRow[];
  for (const row of rows) {
    const res = ctx.db
      .prepare("UPDATE user_quests SET completed_at = ? WHERE id = ? AND completed_at IS NULL")
      .run(nowIso, row.id);
    if (Number(res.changes) !== 1) continue;
    const t = TEMPLATE_BY_CODE.get(row.code);
    createNotification(ctx, userId, {
      kind: "quest",
      title: `Vazifa bajarildi: ${t?.title ?? row.code}`,
      body: `Mukofotni oling: +${row.reward} coin`,
      link: "/quests",
    });
  }
}

/** Recompute state-based quests (reading minutes, enrolling) from the database. */
function refreshStateQuests(ctx: AppContext, userId: number, day: string): void {
  const db = ctx.db;
  const rows = questRows(db, userId, day).filter((r) => {
    const t = TEMPLATE_BY_CODE.get(r.code);
    return t && "state" in t.source && r.completed_at === null;
  });
  if (rows.length === 0) return;
  let minutes: number | null = null;
  let enrolls: number | null = null;
  const update = db.prepare("UPDATE user_quests SET progress = MAX(progress, MIN(target, ?)) WHERE id = ?");
  for (const row of rows) {
    const source = (TEMPLATE_BY_CODE.get(row.code) as QuestTemplate).source as { state: "minutes" | "enroll" };
    let value: number;
    if (source.state === "minutes") {
      if (minutes === null) {
        const a = db
          .prepare("SELECT active_seconds FROM daily_activity WHERE user_id = ? AND day = ?")
          .get(userId, day) as { active_seconds: number } | undefined;
        minutes = Math.floor((a?.active_seconds ?? 0) / 60);
      }
      value = minutes;
    } else {
      if (enrolls === null) {
        const from = new Date(dayStartMs(day)).toISOString();
        const to = new Date(dayStartMs(addDays(day, 1))).toISOString();
        enrolls = (
          db
            .prepare("SELECT COUNT(*) AS n FROM enrollments WHERE user_id = ? AND enrolled_at >= ? AND enrolled_at < ?")
            .get(userId, from, to) as { n: number }
        ).n;
      }
      value = enrolls;
    }
    update.run(value, row.id);
  }
  completeReached(ctx, userId, day);
}

// ---------------------------------------------------------------- events

/** Apply one learning event to today's quests. Never throws (logs instead). */
export function handleLearningEvent(ctx: AppContext, event: LearningEvent): void {
  try {
    if (!event || !Number.isInteger(event.userId)) return;
    const amount = Math.max(1, Math.floor(event.amount ?? 1));
    const day = dayKey(ctx.now());
    atomic(ctx.db, () => {
      const exists = ctx.db.prepare("SELECT 1 FROM users WHERE id = ?").get(event.userId);
      if (!exists) return;
      ensureQuests(ctx, event.userId, day);
      if (event.kind === "active_minutes") {
        refreshStateQuests(ctx, event.userId, day);
        return;
      }
      const codes = QUEST_TEMPLATES.filter((t) => "event" in t.source && t.source.event === event.kind).map(
        (t) => t.code,
      );
      if (codes.length === 0) return;
      const placeholders = codes.map(() => "?").join(", ");
      ctx.db
        .prepare(
          `UPDATE user_quests SET progress = MIN(target, progress + ?)
            WHERE user_id = ? AND day = ? AND completed_at IS NULL AND code IN (${placeholders})`,
        )
        .run(amount, event.userId, day, ...codes);
      completeReached(ctx, event.userId, day);
    });
  } catch (err) {
    console.error("[engagement] learning:event handling failed:", err);
  }
}

const attached = new WeakSet<AppContext>();

/** Subscribe the quest progress listener to ctx.bus (once per context). */
export function attachQuestListener(ctx: AppContext): void {
  if (attached.has(ctx)) return;
  attached.add(ctx);
  ctx.bus.on("learning:event", (event: LearningEvent) => handleLearningEvent(ctx, event));
}

// ---------------------------------------------------------------- read / claim

export interface QuestDto {
  id: number;
  code: string;
  title: string;
  description: string;
  icon: string;
  tier: QuestTier;
  target: number;
  progress: number;
  reward: number;
  completed: boolean;
  claimed: boolean;
}

export interface TodayQuests {
  day: string;
  /** Next Tashkent midnight (ISO): quests reset then. */
  resetsAt: string;
  quests: QuestDto[];
  chest: { coins: number; claimed: boolean; claimedCount: number; total: number };
  balance: number;
}

function toDto(row: QuestRow): QuestDto {
  const t = TEMPLATE_BY_CODE.get(row.code);
  return {
    id: row.id,
    code: row.code,
    title: t?.title ?? row.code,
    description: t?.description ?? "",
    icon: t?.icon ?? "target",
    tier: t?.tier ?? "easy",
    target: row.target,
    progress: Math.min(row.progress, row.target),
    reward: row.reward,
    completed: row.completed_at !== null,
    claimed: row.claimed_at !== null,
  };
}

function view(ctx: AppContext, userId: number, day: string): TodayQuests {
  const rows = questRows(ctx.db, userId, day);
  const chest = ctx.db.prepare("SELECT coins FROM quest_chests WHERE user_id = ? AND day = ?").get(userId, day);
  return {
    day,
    resetsAt: new Date(dayStartMs(addDays(day, 1))).toISOString(),
    quests: rows.map(toDto),
    chest: {
      coins: CHEST_COINS,
      claimed: Boolean(chest),
      claimedCount: rows.filter((r) => r.claimed_at !== null).length,
      total: rows.length,
    },
    balance: coinBalance(ctx.db, userId),
  };
}

export function todayQuests(ctx: AppContext, userId: number): TodayQuests {
  const day = dayKey(ctx.now());
  return atomic(ctx.db, () => {
    ensureQuests(ctx, userId, day);
    refreshStateQuests(ctx, userId, day);
    return view(ctx, userId, day);
  });
}

export interface ClaimResult extends TodayQuests {
  coinsAwarded: number;
  chestOpened: boolean;
  /** Lifetime earned coins + rank after the claim (for the header). */
  lifetimeCoins: number;
  rank: RankInfo;
}

export function claimQuest(ctx: AppContext, userId: number, questId: number): ClaimResult {
  const now = ctx.now();
  const day = dayKey(now);
  return atomic(ctx.db, () => {
    const db = ctx.db;
    const row = db.prepare("SELECT * FROM user_quests WHERE id = ? AND user_id = ?").get(questId, userId) as unknown as
      | QuestRow
      | undefined;
    if (!row) throw notFound("Vazifa topilmadi");
    if (row.day !== day) throw new HttpError(409, "QUEST_EXPIRED", "Bu vazifaning muddati o'tgan");
    refreshStateQuests(ctx, userId, day);
    const claimed = db
      .prepare(
        `UPDATE user_quests SET claimed_at = ?, completed_at = COALESCE(completed_at, ?)
          WHERE id = ? AND user_id = ? AND claimed_at IS NULL AND progress >= target`,
      )
      .run(now.toISOString(), now.toISOString(), questId, userId);
    if (Number(claimed.changes) !== 1) {
      const fresh = db.prepare("SELECT claimed_at FROM user_quests WHERE id = ?").get(questId) as {
        claimed_at: string | null;
      };
      if (fresh.claimed_at) throw new HttpError(409, "QUEST_ALREADY_CLAIMED", "Mukofot allaqachon olingan");
      throw new HttpError(409, "QUEST_NOT_COMPLETE", "Vazifa hali bajarilmagan");
    }
    awardCoins(db, userId, row.reward, "quest", now, day);
    let coinsAwarded = row.reward;

    let chestOpened = false;
    const counts = db
      .prepare(
        "SELECT COUNT(*) AS total, COALESCE(SUM(claimed_at IS NOT NULL), 0) AS claimed FROM user_quests WHERE user_id = ? AND day = ?",
      )
      .get(userId, day) as { total: number; claimed: number };
    if (counts.total > 0 && counts.claimed === counts.total) {
      const chest = db
        .prepare("INSERT OR IGNORE INTO quest_chests (user_id, day, coins, claimed_at) VALUES (?, ?, ?, ?)")
        .run(userId, day, CHEST_COINS, now.toISOString());
      if (Number(chest.changes) === 1) {
        awardCoins(db, userId, CHEST_COINS, "quest", now, day);
        coinsAwarded += CHEST_COINS;
        chestOpened = true;
      }
    }
    onCoinsChanged(ctx, userId); // rank achievements
    const lifetime = (db.prepare("SELECT coins FROM users WHERE id = ?").get(userId) as { coins: number }).coins;
    return { ...view(ctx, userId, day), coinsAwarded, chestOpened, lifetimeCoins: lifetime, rank: getRank(lifetime) };
  });
}
