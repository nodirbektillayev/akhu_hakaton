import type { AppContext } from "../../context.ts";
import { tx } from "../../db/index.ts";
import { HttpError, badRequest } from "../../lib/errors.ts";
import { shuffle } from "../battle/bot.ts";
import {
  DAILY_COIN_CAP,
  emitFinished,
  expireStale,
  finishSession,
  gamesRng,
  insertSession,
  loadOwnSession,
  opaqueId,
  sessionExpired,
  sessionNotActive,
  type FinishInfo,
  type SessionRow,
  type SessionStatus,
} from "./common.ts";
import { requireCourse } from "./courses.ts";
import { hasGlossary, topicGlossary } from "./glossary.ts";

/** Pairs per game (fewer when the opened topics do not have that many terms, down to MEMORY_MIN_PAIRS). */
export const MEMORY_PAIRS = 6;
export const MEMORY_MIN_PAIRS = 4;
/** An unfinished memory game expires this long after it started: it can never be finished afterwards. */
export const MEMORY_TTL_MS = 10 * 60_000;

/** Server-side score: 1000 for a full board, -40 per mistake, -3 per second beyond 20 s; never below 50. */
export function memoryScore(pairs: number, mistakes: number, elapsedMs: number): number {
  const base = Math.round((1000 * pairs) / MEMORY_PAIRS);
  const seconds = Math.ceil(Math.max(0, elapsedMs) / 1000);
  return Math.max(50, base - 40 * mistakes - 3 * Math.max(0, seconds - 20));
}

interface MemoryCard {
  id: string;
  kind: "term" | "definition";
  text: string;
  /** Pair number: the term and the definition of one glossary entry share it. Server-only. */
  pair: number;
  topicId: number;
}

export interface MemoryResult {
  score: number;
  pairs: number;
  mistakes: number;
  moves: number;
  timeMs: number;
  coinsAwarded: number;
  bestScore: number;
  newBest: boolean;
  coinsEarnedToday: number;
  coinsLeftToday: number;
  dailyCap: number;
}

interface MemoryState {
  cards: MemoryCard[];
  /** Matched pairs as [cardId, cardId], in the order they were found. */
  matched: Array<[string, string]>;
  mistakes: number;
  moves: number;
  result?: MemoryResult;
}

export interface MemoryView {
  id: number;
  game: "memory";
  courseId: number;
  status: SessionStatus;
  startedAt: string;
  expiresAt: string;
  /** Server time when this view was built (clients anchor their timer to it). */
  serverNow: string;
  elapsedMs: number;
  pairs: number;
  /** Shuffled cards: id + face only. Which cards pair up is never sent. */
  cards: Array<{ id: string; kind: "term" | "definition"; text: string }>;
  /** Pairs already found (their pairing is no secret any more). */
  matched: Array<[string, string]>;
  mistakes: number;
  moves: number;
  result: MemoryResult | null;
}

export interface FlipResult {
  match: boolean;
  finished: boolean;
  session: MemoryView;
}

function toView(row: SessionRow, now: Date): MemoryView {
  const state = JSON.parse(row.state_json) as MemoryState;
  const end = row.ended_at ? Date.parse(row.ended_at) : now.getTime();
  return {
    id: row.id,
    game: "memory",
    courseId: row.course_id,
    status: row.status,
    startedAt: row.started_at,
    expiresAt: row.expires_at,
    serverNow: now.toISOString(),
    elapsedMs: Math.max(0, end - Date.parse(row.started_at)),
    pairs: state.cards.length / 2,
    cards: state.cards.map((c) => ({ id: c.id, kind: c.kind, text: c.text })),
    matched: state.matched,
    mistakes: state.mistakes,
    moves: state.moves,
    result: state.result ?? null,
  };
}

/** Glossary pairs of the topics this user has opened in the course. */
export function openedGlossaryPairs(ctx: AppContext, userId: number, courseId: number, courseSlug: string) {
  if (!hasGlossary(courseSlug)) return [];
  const topics = ctx.db
    .prepare(
      `SELECT t.id, t.video_url FROM topic_views v JOIN topics t ON t.id = v.topic_id
        WHERE v.user_id = ? AND t.course_id = ? ORDER BY t.position`,
    )
    .all(userId, courseId) as Array<{ id: number; video_url: string }>;
  return topics.flatMap((t) => topicGlossary(courseSlug, t.video_url).map((pair) => ({ ...pair, topicId: t.id })));
}

export function createMemoryGame(ctx: AppContext) {
  const { db } = ctx;
  const rng = () => gamesRng(ctx)();

  function start(userId: number, courseId: number): MemoryView {
    const course = requireCourse(ctx, userId, courseId);
    if (!hasGlossary(course.slug)) {
      throw new HttpError(409, "GLOSSARY_UNAVAILABLE", "Bu kurs uchun Xotira o'yini hozircha mavjud emas");
    }
    const available = openedGlossaryPairs(ctx, userId, courseId, course.slug);
    if (available.length < MEMORY_MIN_PAIRS) {
      throw new HttpError(409, "NOT_ENOUGH_TOPICS", "Xotira o'yini uchun avval kursdagi mavzulardan birini oching", {
        needed: MEMORY_MIN_PAIRS,
        available: available.length,
      });
    }
    const picked = shuffle(available, rng).slice(0, MEMORY_PAIRS);
    const cards = shuffle(
      picked.flatMap((entry, pair): MemoryCard[] => [
        { id: opaqueId(), kind: "term", text: entry.term, pair, topicId: entry.topicId },
        { id: opaqueId(), kind: "definition", text: entry.definition, pair, topicId: entry.topicId },
      ]),
      rng,
    );
    const state: MemoryState = { cards, matched: [], mistakes: 0, moves: 0 };
    const now = ctx.now();
    const id = tx(db, () => {
      expireStale(db, userId, "memory", now.toISOString());
      return insertSession(db, {
        userId,
        game: "memory",
        courseId,
        state,
        now,
        expiresAt: new Date(now.getTime() + MEMORY_TTL_MS),
      });
    });
    return toView(loadOwnSession(db, userId, "memory", id), now);
  }

  function get(userId: number, sessionId: number): MemoryView {
    const now = ctx.now();
    expireStale(db, userId, "memory", now.toISOString());
    return toView(loadOwnSession(db, userId, "memory", sessionId), now);
  }

  function flipPair(userId: number, sessionId: number, a: string, b: string): FlipResult {
    if (a === b) throw new HttpError(400, "SAME_CARD", "Ikki xil kartani tanlang");
    const now = ctx.now();
    const outcome = tx(db, () => {
      const row = loadOwnSession(db, userId, "memory", sessionId);
      if (row.status === "expired") return { kind: "expired" as const };
      if (row.status !== "active") throw sessionNotActive();
      if (Date.parse(row.expires_at) <= now.getTime()) {
        expireStale(db, userId, "memory", now.toISOString());
        return { kind: "expired" as const };
      }
      const state = JSON.parse(row.state_json) as MemoryState;
      const cardA = state.cards.find((c) => c.id === a);
      const cardB = state.cards.find((c) => c.id === b);
      if (!cardA || !cardB) throw badRequest("Bunday karta yo'q");
      const done = new Set(state.matched.flat());
      if (done.has(a) || done.has(b)) {
        throw new HttpError(409, "CARD_ALREADY_MATCHED", "Bu karta allaqachon juftlangan");
      }
      state.moves += 1;
      const match = cardA.pair === cardB.pair;
      if (match) {
        // Keep the term first so clients can render the pair consistently.
        state.matched.push(cardA.kind === "term" ? [a, b] : [b, a]);
      } else {
        state.mistakes += 1;
      }
      if (state.matched.length * 2 < state.cards.length) {
        db.prepare("UPDATE game_sessions SET state_json = ? WHERE id = ?").run(JSON.stringify(state), row.id);
        return { kind: "move" as const, match, finished: false, courseId: row.course_id };
      }
      const timeMs = Math.max(0, now.getTime() - Date.parse(row.started_at));
      const pairs = state.cards.length / 2;
      const score = memoryScore(pairs, state.mistakes, timeMs);
      finishSession(
        ctx,
        row,
        score,
        (info: FinishInfo) => {
          state.result = {
            ...info,
            pairs,
            mistakes: state.mistakes,
            moves: state.moves,
            timeMs,
            dailyCap: DAILY_COIN_CAP,
          };
          return state;
        },
        now,
      );
      return { kind: "move" as const, match, finished: true, courseId: row.course_id };
    });
    if (outcome.kind === "expired") throw sessionExpired();
    if (outcome.finished) emitFinished(ctx, userId, outcome.courseId);
    return {
      match: outcome.match,
      finished: outcome.finished,
      session: toView(loadOwnSession(db, userId, "memory", sessionId), now),
    };
  }

  return { start, get, flipPair };
}
