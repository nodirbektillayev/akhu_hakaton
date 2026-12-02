import type { AppContext, GeneratedQuestion } from "../../context.ts";
import { tx } from "../../db/index.ts";
import { awardCoins } from "../../lib/coins.ts";
import { HttpError, forbidden, notFound } from "../../lib/errors.ts";
import { QUIZ_PASS_PERCENT, isEnrolled } from "../../lib/progress.ts";
import { onBattleFinished } from "../achievements/service.ts";
import { courseProgressPercent, percent, type BattleOutcome } from "../courses/service.ts";
import { sanitizeQuestions } from "../quiz/ai.ts";
import { QUIZ_PASS_COINS, getQuizService } from "../quiz/service.ts";
import {
  ANSWER_GRACE_MS,
  BOTS,
  TIME_PER_QUESTION_MS,
  battleRng,
  planBotAnswer,
  roundPoints,
  shuffle,
  type BotPlan,
  type Difficulty,
  type Rng,
} from "./bot.ts";

export const BATTLE_QUESTION_COUNT = 5;
/** Wait after a battle that was not passed before the same user may start another on that topic. */
export const BATTLE_COOLDOWN_SECONDS = 60;
/** Share of the video's duration that must elapse after first opening the topic. */
export const VIDEO_WATCH_RATIO = 0.6;
/** Assumed length when a topic has no duration (0): 5 minutes, i.e. 3 minutes of watching. */
export const UNKNOWN_VIDEO_DURATION_SEC = 300;

export type BattleStatus = "active" | "finished" | "abandoned";

export interface Round {
  index: number;
  userAnswer: number | null;
  userCorrect: boolean;
  userTimeMs: number;
  userPoints: number;
  botCorrect: boolean;
  botTimeMs: number;
  botPoints: number;
}

export interface BattleReviewItem {
  question: string;
  options: string[];
  chosen: number | null;
  correctIndex: number;
  explanation: string;
}

export interface BattleResult {
  outcome: BattleOutcome;
  correctCount: number;
  total: number;
  passed: boolean;
  coinsAwarded: number;
  topicCompleted: boolean;
  courseProgressPercent: number;
  /** Only when passed: answers must not leak from a failed battle. */
  review: BattleReviewItem[] | null;
  /** Seconds until a new battle may be started (null = no wait). */
  retryAfterSeconds: number | null;
}

export interface BattleState {
  id: number;
  topicId: number;
  status: BattleStatus;
  difficulty: Difficulty;
  bot: { name: string; difficulty: Difficulty };
  totalQuestions: number;
  timePerQuestionSec: number;
  score: { user: number; bot: number };
  currentIndex: number;
  question: { index: number; question: string; options: string[]; botAnswersAtMs: number } | null;
  rounds: Round[];
  result: BattleResult | null;
}

/** A sampled question as stored server-side: options already shuffled, answer included. */
interface StoredQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  /** options[i] is the pool question's options[permutation[i]]. */
  permutation: number[];
  /** Index of the question in the battle's pool (the cached pool, then any fallback top-up). */
  poolIndex: number;
  /** Decided when the question is issued; absent for questions not issued yet. */
  bot?: BotPlan;
}

type StoredResult = Omit<BattleResult, "retryAfterSeconds">;

interface BattleRow {
  id: number;
  user_id: number;
  topic_id: number;
  difficulty: Difficulty;
  status: BattleStatus;
  questions_json: string;
  rounds_json: string;
  current_index: number;
  question_issued_at: string | null;
  user_score: number;
  bot_score: number;
  passed: number | null;
  result_json: string | null;
  ended_at: string | null;
}

interface TopicRow {
  id: number;
  course_id: number;
  duration_sec: number;
}

const videoNotWatched = () =>
  new HttpError(403, "VIDEO_NOT_WATCHED", "Battle uchun avval mavzu videosini ko'ring");
const battleCooldown = (retryAfterSeconds: number) =>
  new HttpError(429, "BATTLE_COOLDOWN", `Yangi battle uchun ${retryAfterSeconds} soniya kuting`, {
    retryAfterSeconds,
  });
const videoTooEarly = (secondsRemaining: number) =>
  new HttpError(409, "VIDEO_TOO_EARLY", "Video hali oxirigacha ko'rilmagan", { secondsRemaining });
const battleNotFound = () => notFound("Battle topilmadi");

export function createBattleService(ctx: AppContext, opts: { rng?: Rng } = {}) {
  const { db } = ctx;
  const quiz = getQuizService(ctx);
  const rng: Rng = () => (opts.rng ?? battleRng(ctx))();

  function loadTopic(topicId: number): TopicRow {
    const row = db.prepare("SELECT id, course_id, duration_sec FROM topics WHERE id = ?").get(topicId) as unknown as
      | TopicRow
      | undefined;
    if (!row) throw notFound("Mavzu topilmadi");
    return row;
  }

  function requireEnrolledTopic(userId: number, topicId: number): TopicRow {
    const topic = loadTopic(topicId);
    if (!isEnrolled(db, userId, topic.course_id)) throw forbidden("Avval kursga yoziling");
    return topic;
  }

  function topicView(userId: number, topicId: number) {
    return db
      .prepare("SELECT first_opened_at, video_watched_at FROM topic_views WHERE user_id = ? AND topic_id = ?")
      .get(userId, topicId) as { first_opened_at: string; video_watched_at: string | null } | undefined;
  }

  // ---- video watched -------------------------------------------------------------

  function markWatched(userId: number, topicId: number): { videoWatched: true } {
    const topic = requireEnrolledTopic(userId, topicId);
    const view = topicView(userId, topicId);
    if (view?.video_watched_at) return { videoWatched: true };
    // Unknown length (e.g. an admin-added topic without a duration) must not mean "no watching".
    const durationSec = topic.duration_sec > 0 ? topic.duration_sec : UNKNOWN_VIDEO_DURATION_SEC;
    const requiredMs = VIDEO_WATCH_RATIO * durationSec * 1000;
    const now = ctx.now();
    // Never opened via the topic-detail GET: the whole required time is still ahead.
    const elapsedMs = view ? now.getTime() - Date.parse(view.first_opened_at) : 0;
    if (!view || elapsedMs < requiredMs) {
      throw videoTooEarly(Math.max(1, Math.ceil((requiredMs - elapsedMs) / 1000)));
    }
    const watched = db.prepare(
      "UPDATE topic_views SET video_watched_at = ? WHERE user_id = ? AND topic_id = ? AND video_watched_at IS NULL",
    ).run(now.toISOString(), userId, topicId);
    if (Number(watched.changes) === 1) {
      ctx.bus.emit("learning:event", { userId, kind: "video_watched", courseId: topic.course_id }); // quests
    }
    return { videoWatched: true };
  }

  // ---- question pool -------------------------------------------------------------

  /**
   * The topic's cached quiz pool (AI-generated via ctx.quizGenerator when configured, else
   * the topic's fallback questions). The quiz service creates/caches it; the stored rows
   * contain the answers and are read here server-side only.
   *
   * A cached pool may hold fewer than BATTLE_QUESTION_COUNT valid questions (an AI
   * generation where malformed questions were dropped). Every battle must still have
   * BATTLE_QUESTION_COUNT questions, so such a pool is topped up with the topic's fallback
   * questions (skipping duplicates of a question already in the pool).
   */
  async function loadPool(userId: number, topicId: number): Promise<GeneratedQuestion[]> {
    await quiz.getQuiz(userId, topicId);
    const row = db.prepare("SELECT questions_json FROM quizzes WHERE topic_id = ?").get(topicId) as
      | { questions_json: string }
      | undefined;
    if (!row) throw new HttpError(503, "QUIZ_UNAVAILABLE", "Bu mavzu uchun savollar hozircha mavjud emas");
    const pool = sanitizeQuestions(JSON.parse(row.questions_json));
    if (pool.length >= BATTLE_QUESTION_COUNT) return pool;
    return [...pool, ...fallbackTopUp(topicId, pool, BATTLE_QUESTION_COUNT - pool.length)];
  }

  /** Up to `needed` of the topic's fallback questions that are not already in `pool`. */
  function fallbackTopUp(topicId: number, pool: GeneratedQuestion[], needed: number): GeneratedQuestion[] {
    const row = db.prepare("SELECT fallback_quiz_json FROM topics WHERE id = ?").get(topicId) as
      | { fallback_quiz_json: string | null }
      | undefined;
    if (!row?.fallback_quiz_json) return [];
    let fallback: GeneratedQuestion[];
    try {
      fallback = sanitizeQuestions(JSON.parse(row.fallback_quiz_json));
    } catch {
      return [];
    }
    const key = (q: GeneratedQuestion) => q.question.trim().toLowerCase();
    const seen = new Set(pool.map(key));
    const extra: GeneratedQuestion[] = [];
    for (const q of shuffle(fallback, rng)) {
      if (extra.length >= needed) break;
      if (seen.has(key(q))) continue;
      seen.add(key(q));
      extra.push(q);
    }
    return extra;
  }

  function sampleQuestions(pool: GeneratedQuestion[]): StoredQuestion[] {
    const picked = shuffle(
      pool.map((_, i) => i),
      rng,
    ).slice(0, BATTLE_QUESTION_COUNT);
    return picked.map((poolIndex) => {
      const src = pool[poolIndex];
      const permutation = shuffle(
        src.options.map((_, i) => i),
        rng,
      );
      return {
        question: src.question,
        options: permutation.map((i) => src.options[i]),
        correctIndex: permutation.indexOf(src.correctIndex),
        explanation: src.explanation,
        permutation,
        poolIndex,
      };
    });
  }

  // ---- cooldown ------------------------------------------------------------------

  /**
   * Seconds left before a new battle may start on this topic, counted from the last
   * not-passed battle:
   * - a finished battle that failed counts from when it ended;
   * - a battle with at least one answer that was never finished (still active, or already
   *   abandoned by a restart) counts from its last answer, as if it had been failed then.
   *   Restarting mid-battle is therefore never a way around the cooldown: the restart
   *   that would abandon such a battle is itself refused until the cooldown has passed
   *   (the battle stays active meanwhile, so it can still be finished).
   * A battle abandoned before any answer never counts.
   */
  function cooldownRemaining(userId: number, topicId: number, nowMs: number): number {
    const last = db
      .prepare(
        `SELECT CASE WHEN status = 'finished' THEN ended_at
                     ELSE COALESCE(question_issued_at, ended_at) END AS at
           FROM battles
          WHERE user_id = ? AND topic_id = ?
            AND ((status = 'finished' AND passed = 0 AND ended_at IS NOT NULL)
                 OR (status IN ('active', 'abandoned') AND current_index > 0))
          ORDER BY at DESC LIMIT 1`,
      )
      .get(userId, topicId) as { at: string | null } | undefined;
    if (!last?.at) return 0;
    const remainingMs = BATTLE_COOLDOWN_SECONDS * 1000 - (nowMs - Date.parse(last.at));
    return remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
  }

  // ---- state ---------------------------------------------------------------------

  function loadOwnBattle(userId: number, battleId: number): BattleRow {
    const row = db.prepare("SELECT * FROM battles WHERE id = ?").get(battleId) as unknown as BattleRow | undefined;
    // Someone else's battle is indistinguishable from a missing one.
    if (!row || row.user_id !== userId) throw battleNotFound();
    return row;
  }

  function toState(row: BattleRow): BattleState {
    const questions = JSON.parse(row.questions_json) as StoredQuestion[];
    const rounds = JSON.parse(row.rounds_json) as Round[];
    const current = row.status === "active" ? questions[row.current_index] : undefined;
    let result: BattleResult | null = null;
    if (row.status === "finished" && row.result_json) {
      const stored = JSON.parse(row.result_json) as StoredResult;
      let retryAfterSeconds: number | null = null;
      if (!stored.passed && row.ended_at) {
        const remainingMs = BATTLE_COOLDOWN_SECONDS * 1000 - (ctx.now().getTime() - Date.parse(row.ended_at));
        retryAfterSeconds = remainingMs > 0 ? Math.ceil(remainingMs / 1000) : null;
      }
      result = { ...stored, retryAfterSeconds };
    }
    return {
      id: row.id,
      topicId: row.topic_id,
      status: row.status,
      difficulty: row.difficulty,
      bot: { name: BOTS[row.difficulty].name, difficulty: row.difficulty },
      totalQuestions: questions.length,
      timePerQuestionSec: TIME_PER_QUESTION_MS / 1000,
      score: { user: row.user_score, bot: row.bot_score },
      currentIndex: row.current_index,
      // Only the public part of the current question; the bot's correctness stays hidden.
      question: current
        ? {
            index: row.current_index,
            question: current.question,
            options: [...current.options],
            botAnswersAtMs: current.bot?.timeMs ?? 0,
          }
        : null,
      rounds,
      result,
    };
  }

  // ---- start ---------------------------------------------------------------------

  async function start(userId: number, topicId: number, difficulty: Difficulty): Promise<BattleState> {
    requireEnrolledTopic(userId, topicId);
    if (!topicView(userId, topicId)?.video_watched_at) throw videoNotWatched();
    const early = cooldownRemaining(userId, topicId, ctx.now().getTime());
    if (early > 0) throw battleCooldown(early);

    const pool = await loadPool(userId, topicId);

    // Everything below is synchronous: re-check the cooldown after the await (it also
    // covers an answer given in the active battle meanwhile). Throwing here changes nothing:
    // the active battle is only abandoned once the start is allowed.
    const now = ctx.now();
    const nowIso = now.toISOString();
    const battleId = tx(db, () => {
      const wait = cooldownRemaining(userId, topicId, now.getTime());
      if (wait > 0) throw battleCooldown(wait);
      db.prepare(
        `UPDATE battles SET status = 'abandoned', ended_at = ?
          WHERE user_id = ? AND topic_id = ? AND status = 'active'`,
      ).run(nowIso, userId, topicId);
      const questions = sampleQuestions(pool);
      questions[0].bot = planBotAnswer(difficulty, rng);
      return Number(
        db
          .prepare(
            `INSERT INTO battles (user_id, topic_id, difficulty, status, questions_json, rounds_json,
                                  current_index, question_issued_at, created_at)
             VALUES (?, ?, ?, 'active', ?, '[]', 0, ?, ?)`,
          )
          .run(userId, topicId, difficulty, JSON.stringify(questions), nowIso, nowIso).lastInsertRowid,
      );
    });
    return toState(loadOwnBattle(userId, battleId));
  }

  function getState(userId: number, battleId: number): BattleState {
    return toState(loadOwnBattle(userId, battleId));
  }

  // ---- answer --------------------------------------------------------------------

  function answer(
    userId: number,
    battleId: number,
    index: number,
    chosen: number | null,
  ): { round: Round; battle: BattleState } {
    const now = ctx.now();
    const nowIso = now.toISOString();

    const round = tx(db, () => {
      const row = loadOwnBattle(userId, battleId);
      if (row.status !== "active") throw new HttpError(409, "BATTLE_NOT_ACTIVE", "Battle allaqachon tugagan");
      if (index !== row.current_index) {
        throw new HttpError(409, "WRONG_QUESTION_INDEX", "Savol raqami noto'g'ri", {
          currentIndex: row.current_index,
        });
      }
      const questions = JSON.parse(row.questions_json) as StoredQuestion[];
      const rounds = JSON.parse(row.rounds_json) as Round[];
      const q = questions[index];
      const bot = q.bot ?? planBotAnswer(row.difficulty, rng);

      // Timed by the server from when the question was issued; late answers count as timeouts.
      const issuedMs = Date.parse(row.question_issued_at ?? nowIso);
      const elapsedMs = Math.max(0, now.getTime() - issuedMs);
      const late = elapsedMs > TIME_PER_QUESTION_MS + ANSWER_GRACE_MS;
      const userAnswer = late ? null : chosen;
      const userCorrect = userAnswer !== null && userAnswer === q.correctIndex;
      const userTimeMs = Math.min(elapsedMs, TIME_PER_QUESTION_MS);

      const r: Round = {
        index,
        userAnswer,
        userCorrect,
        userTimeMs,
        userPoints: roundPoints(userCorrect, userTimeMs),
        botCorrect: bot.correct,
        botTimeMs: bot.timeMs,
        botPoints: roundPoints(bot.correct, bot.timeMs),
      };
      rounds.push(r);
      const nextIndex = index + 1;
      const userScore = row.user_score + r.userPoints;
      const botScore = row.bot_score + r.botPoints;

      if (nextIndex < questions.length) {
        questions[nextIndex].bot = planBotAnswer(row.difficulty, rng);
        db.prepare(
          `UPDATE battles SET questions_json = ?, rounds_json = ?, current_index = ?, question_issued_at = ?,
                              user_score = ?, bot_score = ?
            WHERE id = ?`,
        ).run(JSON.stringify(questions), JSON.stringify(rounds), nextIndex, nowIso, userScore, botScore, row.id);
        return r;
      }

      // ---- finish: progress + coins in the same transaction ----
      const total = questions.length;
      const correctCount = rounds.filter((x) => x.userCorrect).length;
      const score = percent(correctCount, total);
      const passed = score >= QUIZ_PASS_PERCENT;
      const outcome: BattleOutcome = userScore > botScore ? "win" : userScore < botScore ? "lose" : "draw";

      const before = db
        .prepare("SELECT completed_at FROM topic_progress WHERE user_id = ? AND topic_id = ?")
        .get(userId, row.topic_id) as { completed_at: string | null } | undefined;
      const wasCompleted = Boolean(before?.completed_at);
      db.prepare(
        `INSERT INTO topic_progress (user_id, topic_id, best_score, completed_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (user_id, topic_id) DO UPDATE SET
           best_score   = MAX(best_score, excluded.best_score),
           completed_at = COALESCE(completed_at, excluded.completed_at)`,
      ).run(userId, row.topic_id, score, passed ? nowIso : null);

      let coinsAwarded = 0;
      if (passed && !wasCompleted) {
        awardCoins(db, userId, QUIZ_PASS_COINS, "quiz_pass", now);
        coinsAwarded += QUIZ_PASS_COINS;
      }
      if (outcome === "win") {
        const firstWin = db
          .prepare(
            `INSERT OR IGNORE INTO battle_wins (user_id, topic_id, difficulty, battle_id, won_at)
             VALUES (?, ?, ?, ?, ?)`,
          )
          .run(userId, row.topic_id, row.difficulty, row.id, nowIso);
        if (Number(firstWin.changes) === 1) {
          const bonus = BOTS[row.difficulty].winBonus;
          awardCoins(db, userId, bonus, "battle_win", now);
          coinsAwarded += bonus;
        }
      }

      const topic = loadTopic(row.topic_id);
      const result: StoredResult = {
        outcome,
        correctCount,
        total,
        passed,
        coinsAwarded,
        topicCompleted: wasCompleted || passed,
        courseProgressPercent: courseProgressPercent(db, userId, topic.course_id),
        review: passed
          ? questions.map((x, i) => ({
              question: x.question,
              options: [...x.options],
              chosen: rounds[i]?.userAnswer ?? null,
              correctIndex: x.correctIndex,
              explanation: x.explanation,
            }))
          : null,
      };
      db.prepare(
        `UPDATE battles SET questions_json = ?, rounds_json = ?, current_index = ?, question_issued_at = NULL,
                            user_score = ?, bot_score = ?, status = 'finished', outcome = ?, passed = ?,
                            result_json = ?, ended_at = ?
          WHERE id = ?`,
      ).run(
        JSON.stringify(questions),
        JSON.stringify(rounds),
        nextIndex,
        userScore,
        botScore,
        outcome,
        passed ? 1 : 0,
        JSON.stringify(result),
        nowIso,
        row.id,
      );
      onBattleFinished(ctx, userId); // achievements: wins, perfect battle, topic/course completion, ranks
      return r;
    });

    const battle = getState(userId, battleId);
    // This answer finished the battle (answering a finished battle throws above): quests, after commit.
    if (battle.status === "finished") {
      ctx.bus.emit("learning:event", { userId, kind: "battle_finished" });
      if (battle.result?.outcome === "win") ctx.bus.emit("learning:event", { userId, kind: "battle_won" });
    }
    return { round, battle };
  }

  return { markWatched, start, getState, answer };
}
