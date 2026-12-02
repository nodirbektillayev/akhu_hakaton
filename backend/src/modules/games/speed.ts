import type { AppContext, GeneratedQuestion } from "../../context.ts";
import { tx } from "../../db/index.ts";
import { HttpError } from "../../lib/errors.ts";
import { shuffle } from "../battle/bot.ts";
import { sanitizeQuestions } from "../quiz/ai.ts";
import { getQuizService } from "../quiz/service.ts";
import {
  DAILY_COIN_CAP,
  emitFinished,
  expireStale,
  finishSession,
  gamesRng,
  insertSession,
  loadOwnSession,
  sessionExpired,
  sessionNotActive,
  type FinishInfo,
  type SessionRow,
  type SessionStatus,
} from "./common.ts";
import { passedTopics, requireCourse } from "./courses.ts";

/** Length of a round, timed by the server from the start. */
export const SPEED_DURATION_MS = 60_000;
/** A round counts as "played" (daily quests) only with at least this many answers. */
export const SPEED_MIN_ANSWERS_TO_COUNT = 5;
/** Network slack: answers up to this much after the deadline still count. */
export const SPEED_GRACE_MS = 2_000;
/**
 * After the deadline (+grace) the client has this long to collect the result. A round that
 * is not finished by then expires: it can never be finished, so it never pays coins.
 */
export const SPEED_FINISH_WINDOW_MS = 60_000;
/** Questions prepared per round (the pool repeats, reshuffled, when it is smaller). */
export const SPEED_MAX_QUESTIONS = 60;
/** A round needs at least this many distinct questions. */
export const SPEED_MIN_POOL = 4;
export const SPEED_BASE_POINTS = 20;
/** A wrong answer costs this much (the score never drops below 0): random guessing does not pay. */
export const SPEED_WRONG_PENALTY = 10;

/** Multiplier for a correct answer that makes the streak `streak` long: x1, x2 from 3 in a row, x3 from 6. */
export function speedMultiplier(streak: number): number {
  return streak >= 6 ? 3 : streak >= 3 ? 2 : 1;
}

interface SpeedQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  topicId: number;
  topicTitle: string;
}

interface SpeedAnswer {
  index: number;
  chosen: number;
  correct: boolean;
  points: number;
}

export interface SpeedReviewItem {
  question: string;
  options: string[];
  chosen: number;
  /** null while the topic is not completed yet (its answers stay hidden until the battle is won). */
  correctIndex: number | null;
  topicId: number;
  topicTitle: string;
}

export interface SpeedResult {
  score: number;
  answered: number;
  correctCount: number;
  bestStreak: number;
  coinsAwarded: number;
  bestScore: number;
  newBest: boolean;
  coinsEarnedToday: number;
  coinsLeftToday: number;
  dailyCap: number;
  /** The wrong answers of the round. */
  review: SpeedReviewItem[];
}

interface SpeedState {
  questions: SpeedQuestion[];
  answers: SpeedAnswer[];
  current: number;
  streak: number;
  bestStreak: number;
  result?: SpeedResult;
}

export interface PublicSpeedQuestion {
  index: number;
  question: string;
  options: string[];
  topicTitle: string;
}

export interface SpeedView {
  id: number;
  game: "speed";
  courseId: number;
  status: SessionStatus;
  startedAt: string;
  serverNow: string;
  durationMs: number;
  graceMs: number;
  /** Time left in the round by the server's clock (0 once it is over). */
  remainingMs: number;
  score: number;
  streak: number;
  /** Multiplier the next correct answer earns. */
  nextMultiplier: number;
  answered: number;
  correctCount: number;
  /** The current question, without its answer; null once the round is over. */
  question: PublicSpeedQuestion | null;
  result: SpeedResult | null;
}

export interface SpeedAnswerResult {
  /** false when the answer came after the deadline (+grace): it was not counted and the round is over. */
  accepted: boolean;
  correct: boolean;
  points: number;
  finished: boolean;
  session: SpeedView;
}

function publicQuestion(state: SpeedState): PublicSpeedQuestion | null {
  const q = state.questions[state.current];
  if (!q) return null;
  return { index: state.current, question: q.question, options: [...q.options], topicTitle: q.topicTitle };
}

function toView(row: SessionRow, now: Date): SpeedView {
  const state = JSON.parse(row.state_json) as SpeedState;
  const elapsed = now.getTime() - Date.parse(row.started_at);
  const active = row.status === "active";
  const inTime = active && elapsed <= SPEED_DURATION_MS + SPEED_GRACE_MS;
  return {
    id: row.id,
    game: "speed",
    courseId: row.course_id,
    status: row.status,
    startedAt: row.started_at,
    serverNow: now.toISOString(),
    durationMs: SPEED_DURATION_MS,
    graceMs: SPEED_GRACE_MS,
    remainingMs: active ? Math.max(0, SPEED_DURATION_MS - elapsed) : 0,
    score: row.status === "finished" ? row.score : scoreOf(state),
    streak: state.streak,
    nextMultiplier: speedMultiplier(state.streak + 1),
    answered: state.answers.length,
    correctCount: state.answers.filter((a) => a.correct).length,
    question: inTime ? publicQuestion(state) : null,
    result: state.result ?? null,
  };
}

/** Running score: sum of answer points, floored at 0 after every answer. */
function scoreOf(state: SpeedState): number {
  let score = 0;
  for (const a of state.answers) score = Math.max(0, score + a.points);
  return score;
}

export function createSpeedGame(ctx: AppContext) {
  const { db } = ctx;
  const quiz = getQuizService(ctx);
  const rng = () => gamesRng(ctx)();

  /** The cached pool of a topic plus its fallback questions (deduplicated). Answers stay server-side. */
  async function topicQuestions(userId: number, topicId: number): Promise<GeneratedQuestion[]> {
    try {
      await quiz.getQuiz(userId, topicId);
    } catch {
      // No cached pool and none could be made: the fallback questions below may still work.
    }
    const cached = db.prepare("SELECT questions_json FROM quizzes WHERE topic_id = ?").get(topicId) as
      | { questions_json: string }
      | undefined;
    const fallback = db.prepare("SELECT fallback_quiz_json FROM topics WHERE id = ?").get(topicId) as
      | { fallback_quiz_json: string | null }
      | undefined;
    const out: GeneratedQuestion[] = [];
    const seen = new Set<string>();
    for (const raw of [cached?.questions_json, fallback?.fallback_quiz_json]) {
      if (!raw) continue;
      let list: GeneratedQuestion[];
      try {
        list = sanitizeQuestions(JSON.parse(raw));
      } catch {
        continue;
      }
      for (const q of list) {
        const key = q.question.trim().toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(q);
      }
    }
    return out;
  }

  /** SPEED_MAX_QUESTIONS questions: the pool in random order, reshuffled each time it runs out. */
  function buildRound(pool: Array<GeneratedQuestion & { topicId: number; topicTitle: string }>): SpeedQuestion[] {
    const out: SpeedQuestion[] = [];
    let last = -1;
    while (out.length < SPEED_MAX_QUESTIONS) {
      let order = shuffle(
        pool.map((_, i) => i),
        rng,
      );
      // Never the same question twice in a row across a reshuffle.
      if (order[0] === last && order.length > 1) order = [...order.slice(1), order[0]];
      for (const i of order) {
        if (out.length >= SPEED_MAX_QUESTIONS) break;
        const src = pool[i];
        const permutation = shuffle(
          src.options.map((_, k) => k),
          rng,
        );
        out.push({
          question: src.question,
          options: permutation.map((k) => src.options[k]),
          correctIndex: permutation.indexOf(src.correctIndex),
          topicId: src.topicId,
          topicTitle: src.topicTitle,
        });
        last = i;
      }
    }
    return out;
  }

  async function start(userId: number, courseId: number): Promise<SpeedView> {
    requireCourse(ctx, userId, courseId);
    const topics = passedTopics(ctx, userId, courseId);
    if (topics.length === 0) {
      throw new HttpError(409, "NO_PASSED_TOPICS", "Tezkor savollar uchun avval kamida bitta mavzu battle'idan o'ting");
    }
    const pool: Array<GeneratedQuestion & { topicId: number; topicTitle: string }> = [];
    for (const t of topics) {
      for (const q of await topicQuestions(userId, t.id)) pool.push({ ...q, topicId: t.id, topicTitle: t.title });
    }
    if (pool.length < SPEED_MIN_POOL) {
      throw new HttpError(503, "QUIZ_UNAVAILABLE", "Savollar hozircha yetarli emas, keyinroq urinib ko'ring");
    }
    const state: SpeedState = { questions: buildRound(pool), answers: [], current: 0, streak: 0, bestStreak: 0 };
    const now = ctx.now();
    const id = tx(db, () => {
      expireStale(db, userId, "speed", now.toISOString());
      return insertSession(db, {
        userId,
        game: "speed",
        courseId,
        state,
        now,
        expiresAt: new Date(now.getTime() + SPEED_DURATION_MS + SPEED_GRACE_MS + SPEED_FINISH_WINDOW_MS),
      });
    });
    return toView(loadOwnSession(db, userId, "speed", id), now);
  }

  function get(userId: number, sessionId: number): SpeedView {
    const now = ctx.now();
    expireStale(db, userId, "speed", now.toISOString());
    return toView(loadOwnSession(db, userId, "speed", sessionId), now);
  }

  /** Inside tx: finish the round with its current answers. */
  function finalize(row: SessionRow, state: SpeedState, now: Date): void {
    const score = scoreOf(state);
    const completed = new Set(
      (
        db
          .prepare("SELECT topic_id FROM topic_progress WHERE user_id = ? AND completed_at IS NOT NULL")
          .all(row.user_id) as Array<{ topic_id: number }>
      ).map((r) => r.topic_id),
    );
    const review: SpeedReviewItem[] = state.answers
      .filter((a) => !a.correct)
      .map((a) => {
        const q = state.questions[a.index];
        return {
          question: q.question,
          options: [...q.options],
          chosen: a.chosen,
          correctIndex: completed.has(q.topicId) ? q.correctIndex : null,
          topicId: q.topicId,
          topicTitle: q.topicTitle,
        };
      });
    finishSession(
      ctx,
      row,
      score,
      (info: FinishInfo) => {
        state.result = {
          ...info,
          answered: state.answers.length,
          correctCount: state.answers.filter((a) => a.correct).length,
          bestStreak: state.bestStreak,
          dailyCap: DAILY_COIN_CAP,
          review,
        };
        return state;
      },
      now,
    );
  }

  /** Load the active round inside tx; "expired" when its finish window has passed. */
  function loadActive(userId: number, sessionId: number, now: Date) {
    const row = loadOwnSession(db, userId, "speed", sessionId);
    if (row.status === "expired") return { kind: "expired" as const };
    if (row.status === "finished") return { kind: "finished" as const, row };
    if (row.status !== "active") throw sessionNotActive();
    if (Date.parse(row.expires_at) <= now.getTime()) {
      expireStale(db, userId, "speed", now.toISOString());
      return { kind: "expired" as const };
    }
    return { kind: "active" as const, row, state: JSON.parse(row.state_json) as SpeedState };
  }

  function answer(userId: number, sessionId: number, index: number, chosen: number): SpeedAnswerResult {
    const now = ctx.now();
    const out = tx(db, () => {
      const loaded = loadActive(userId, sessionId, now);
      if (loaded.kind === "expired") return { kind: "expired" as const };
      if (loaded.kind === "finished") throw sessionNotActive();
      const { row, state } = loaded;
      const elapsed = now.getTime() - Date.parse(row.started_at);
      if (elapsed > SPEED_DURATION_MS + SPEED_GRACE_MS) {
        finalize(row, state, now); // too late: not counted, the round is over
        return { kind: "done" as const, accepted: false, correct: false, points: 0, finished: true, courseId: row.course_id };
      }
      if (index !== state.current) {
        throw new HttpError(409, "WRONG_QUESTION_INDEX", "Savol raqami noto'g'ri", { currentIndex: state.current });
      }
      const q = state.questions[index];
      const correct = chosen === q.correctIndex;
      const before = scoreOf(state);
      if (correct) {
        state.streak += 1;
        state.bestStreak = Math.max(state.bestStreak, state.streak);
      } else {
        state.streak = 0;
      }
      const raw = correct ? SPEED_BASE_POINTS * speedMultiplier(state.streak) : -SPEED_WRONG_PENALTY;
      state.answers.push({ index, chosen, correct, points: raw });
      state.current += 1;
      const points = scoreOf(state) - before;
      if (state.current >= state.questions.length) {
        finalize(row, state, now);
        return { kind: "done" as const, accepted: true, correct, points, finished: true, courseId: row.course_id };
      }
      db.prepare("UPDATE game_sessions SET state_json = ?, score = ? WHERE id = ?").run(
        JSON.stringify(state),
        scoreOf(state),
        row.id,
      );
      return { kind: "done" as const, accepted: true, correct, points, finished: false, courseId: row.course_id };
    });
    if (out.kind === "expired") throw sessionExpired();
    if (out.finished) emitFinished(ctx, userId, out.courseId);
    return {
      accepted: out.accepted,
      correct: out.correct,
      points: out.points,
      finished: out.finished,
      session: toView(loadOwnSession(db, userId, "speed", sessionId), now),
    };
  }

  /** End the round (when the timer runs out, or early). Idempotent for a finished round. */
  function finish(userId: number, sessionId: number): SpeedView {
    const now = ctx.now();
    const out = tx(db, () => {
      const loaded = loadActive(userId, sessionId, now);
      if (loaded.kind === "expired") return { kind: "expired" as const };
      if (loaded.kind === "finished") return { kind: "already" as const };
      finalize(loaded.row, loaded.state, now);
      return { kind: "finished" as const, courseId: loaded.row.course_id, answered: loaded.state.answers.length };
    });
    if (out.kind === "expired") throw sessionExpired();
    // An empty start->finish must not count as "played" for daily quests (quest-coin farming).
    if (out.kind === "finished" && out.answered >= SPEED_MIN_ANSWERS_TO_COUNT) emitFinished(ctx, userId, out.courseId);
    return toView(loadOwnSession(db, userId, "speed", sessionId), now);
  }

  return { start, get, answer, finish };
}
