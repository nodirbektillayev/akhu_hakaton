import { randomUUID } from "node:crypto";
import type { AppContext, GeneratedQuestion, LearningEventKind } from "../../context.ts";
import { tx } from "../../db/index.ts";
import { awardCoins } from "../../lib/coins.ts";
import { HttpError, badRequest, forbidden, notFound } from "../../lib/errors.ts";
import { isEnrolled } from "../../lib/progress.ts";
import { getRank } from "../../lib/ranks.ts";
import { dayKey } from "../../lib/time.ts";
import { createNotification, onCoinsChanged } from "../achievements/service.ts";
import { ANSWER_GRACE_MS, TIME_PER_QUESTION_MS, roundPoints, shuffle, type Rng } from "../battle/bot.ts";
import { sanitizeQuestions } from "../quiz/ai.ts";
import { getQuizService } from "../quiz/service.ts";

/*
 * Live PvP duel engine. Everything that decides the outcome happens here, on the server:
 * - both players get the same questions (options already shuffled) at the same moment;
 * - the client only ever sees question text + options; the correct index and explanation
 *   leave the server in the round result, i.e. after the round has closed for both players;
 * - answers are timed by the server clock (ctx.now()) from when the question was issued,
 *   one answer per player per round, and only for the match the player is actually in.
 * Matches in progress live in memory (one process); a finished duel is persisted in one
 * transaction together with its coins.
 */

export const DUEL_QUESTION_COUNT = 5;
/** After this long in the queue without an opponent the client is offered a bot battle. */
export const QUEUE_BOT_OFFER_MS = 20_000;
/** A queue entry is dropped after this long. */
export const QUEUE_MAX_WAIT_MS = 120_000;
export const CHALLENGE_TTL_MS = 30_000;
/** "Match found" screen before the first question. */
export const INTRO_MS = 3_000;
/** Round result shown before the next question is issued. */
export const REVEAL_MS = 3_000;
/** A player whose duel sockets are all gone loses after this long unless they come back. */
export const DISCONNECT_GRACE_MS = 15_000;
export const DUEL_WIN_COINS = 8;
/** At most this many duel_win awards per user per Tashkent day. */
export const DUEL_DAILY_WIN_AWARDS = 5;
/** The same two players produce at most this many rewarded duels per Tashkent day. */
export const DUEL_PAIR_DAILY_AWARDS = 2;
/** A win by forfeit pays coins only if at least this many rounds had been played. */
export const FORFEIT_MIN_ROUNDS_FOR_COINS = 3;

// ---------------------------------------------------------------- injectables

/** Timer abstraction so tests can drive time together with ctx.now(). */
export interface Scheduler {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export const realScheduler: Scheduler = {
  set: (fn, ms) => {
    const t = setTimeout(fn, ms);
    t.unref?.();
    return t;
  },
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

const schedulerByCtx = new WeakMap<AppContext, Scheduler>();
const rngByCtx = new WeakMap<AppContext, Rng>();

export function setDuelScheduler(ctx: AppContext, scheduler: Scheduler): void {
  schedulerByCtx.set(ctx, scheduler);
}
export function setDuelRng(ctx: AppContext, rng: Rng): void {
  rngByCtx.set(ctx, rng);
}

/** Delivery of server events to every socket of one user (Socket.IO room `user:<id>`). */
export interface DuelTransport {
  emit(userId: number, event: string, payload: unknown): void;
}

// ---------------------------------------------------------------- types

export interface PlayerPublic {
  id: number;
  displayName: string;
  rank: { key: string; name: string };
}

interface StoredQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

interface Answer {
  choice: number | null;
  correct: boolean;
  timeMs: number;
  points: number;
}

interface RoundRecord {
  index: number;
  correctIndex: number;
  answers: Record<number, Answer>;
}

interface MatchPlayer {
  info: PlayerPublic;
  score: number;
  correct: number;
  connected: boolean;
  graceTimer: unknown;
  graceUntil: number | null;
}

type Phase = "intro" | "question" | "reveal" | "finished";
export type DuelMode = "queue" | "challenge";
export type EndReason = "completed" | "forfeit" | "abandoned";
export type CoinNote = "daily_cap" | "pair_cap" | "forfeit_early" | null;

interface Match {
  id: string;
  topic: { id: number; courseId: number; title: string };
  mode: DuelMode;
  players: [MatchPlayer, MatchPlayer];
  questions: StoredQuestion[];
  round: number;
  phase: Phase;
  /** Server ms at which the current question was issued. */
  issuedAt: number;
  /** Server ms at which the next question will be issued (intro / reveal). */
  nextAt: number | null;
  answers: Map<number, Answer>;
  rounds: RoundRecord[];
  timer: unknown;
  startedAt: Date;
}

interface QueueEntry {
  userId: number;
  topicId: number;
  joinedAt: number;
  botOffered: boolean;
  timers: unknown[];
}

interface Challenge {
  id: string;
  fromId: number;
  toId: number;
  topicId: number;
  expiresAt: number;
  timer: unknown;
}

interface TopicRow {
  id: number;
  course_id: number;
  title: string;
}

export interface QuestionView {
  matchId: string;
  round: number;
  total: number;
  question: string;
  options: string[];
  timeLimitMs: number;
  /** How long the server clock for this question has been running. */
  elapsedMs: number;
}

export interface RoundResultView {
  matchId: string;
  round: number;
  correctIndex: number;
  explanation: string;
  answers: Array<{ userId: number; choice: number | null; correct: boolean; timeMs: number; points: number }>;
  scores: Array<{ userId: number; score: number }>;
  last: boolean;
  nextInMs: number | null;
}

export interface MatchView {
  matchId: string;
  topic: { id: number; title: string; courseId: number };
  mode: DuelMode;
  you: number;
  players: Array<PlayerPublic & { score: number; correctCount: number; connected: boolean }>;
  totalRounds: number;
  timeLimitMs: number;
  revealMs: number;
  round: number;
  phase: Exclude<Phase, "finished">;
  /** ms until the next question when phase is intro/reveal. */
  nextInMs: number | null;
  question: QuestionView | null;
  /** This player's own choice for the open round (never the opponent's). */
  myAnswer: number | null;
  answeredUserIds: number[];
  rounds: RoundResultView[];
}

export interface FinishedView {
  matchId: string;
  topic: { id: number; title: string; courseId: number };
  duelId: number | null;
  reason: EndReason;
  winnerId: number | null;
  forfeitUserId: number | null;
  you: number;
  players: Array<PlayerPublic & { score: number; correctCount: number; coins: number }>;
  coinsAwarded: number;
  coinNote: CoinNote;
  /** Only rounds that were actually played (closed): unplayed questions never leak. */
  review: Array<{
    question: string;
    options: string[];
    correctIndex: number;
    explanation: string;
    answers: Array<{ userId: number; choice: number | null; correct: boolean; points: number }>;
  }>;
}

export interface InviteView {
  challengeId: string;
  from: PlayerPublic;
  topic: { id: number; title: string; courseId: number };
  expiresInMs: number;
}

// ---------------------------------------------------------------- errors

const alreadyInDuel = () => new HttpError(409, "ALREADY_IN_DUEL", "Siz allaqachon duel o'ynayapsiz");
const opponentBusy = () => new HttpError(409, "OPPONENT_BUSY", "Raqib hozir boshqa duelda");
const notInMatch = () => new HttpError(409, "NOT_IN_MATCH", "Siz bu duelda ishtirok etmayapsiz");
const roundClosed = () => new HttpError(409, "ROUND_CLOSED", "Bu raund yopilgan");
const wrongRound = (current: number) =>
  new HttpError(409, "WRONG_ROUND", "Raund raqami noto'g'ri", { currentRound: current });
const alreadyAnswered = () => new HttpError(409, "ALREADY_ANSWERED", "Bu savolga allaqachon javob berdingiz");
const challengeGone = () => new HttpError(404, "CHALLENGE_NOT_FOUND", "Taklif topilmadi yoki muddati o'tgan");
const unavailable = () => new HttpError(503, "DUEL_UNAVAILABLE", "Duel hozircha mavjud emas");

// ---------------------------------------------------------------- engine

export type DuelEngine = ReturnType<typeof createDuelEngine>;

export function createDuelEngine(ctx: AppContext) {
  const { db } = ctx;
  const quiz = getQuizService(ctx);
  let transport: DuelTransport = { emit() {} };
  const sched = () => schedulerByCtx.get(ctx) ?? realScheduler;
  const rng: Rng = () => (rngByCtx.get(ctx) ?? Math.random)();
  const nowMs = () => ctx.now().getTime();

  /** Socket ids per user that are on the duel screen (sent any duel event). */
  const presence = new Map<number, Set<string>>();
  const queues = new Map<number, QueueEntry[]>();
  const queuedBy = new Map<number, QueueEntry>();
  const challenges = new Map<string, Challenge>();
  const matches = new Map<string, Match>();
  const matchOf = new Map<number, Match>();
  const timers = new Set<unknown>();
  let disposed = false;

  function later(fn: () => void, ms: number): unknown {
    const handle: { h: unknown } = { h: null };
    handle.h = sched().set(() => {
      timers.delete(handle.h);
      if (disposed) return;
      try {
        fn();
      } catch (err) {
        console.error("[duel] timer failed:", err);
      }
    }, ms);
    timers.add(handle.h);
    return handle.h;
  }
  function stop(h: unknown): void {
    if (h === null || h === undefined) return;
    timers.delete(h);
    sched().clear(h);
  }
  function send(userId: number, event: string, payload: unknown): void {
    try {
      transport.emit(userId, event, payload);
    } catch (err) {
      console.error(`[duel] emit ${event} failed:`, err);
    }
  }

  // ---- lookups / gates ------------------------------------------------------------

  function loadTopic(topicId: number): TopicRow {
    const row = db.prepare("SELECT id, course_id, title FROM topics WHERE id = ?").get(topicId) as unknown as
      | TopicRow
      | undefined;
    if (!row) throw notFound("Mavzu topilmadi");
    return row;
  }

  function playerInfo(userId: number): PlayerPublic | null {
    const row = db.prepare("SELECT id, display_name, coins FROM users WHERE id = ?").get(userId) as
      | { id: number; display_name: string; coins: number }
      | undefined;
    if (!row) return null;
    const rank = getRank(row.coins);
    return { id: row.id, displayName: row.display_name, rank: { key: rank.key, name: rank.name } };
  }

  /**
   * Duels reveal each round's correct answer, and they share the battle's question pool, so a
   * duel is only open on topics whose battle the player has already passed.
   */
  function hasPassed(userId: number, topicId: number): boolean {
    const row = db
      .prepare("SELECT completed_at FROM topic_progress WHERE user_id = ? AND topic_id = ?")
      .get(userId, topicId) as { completed_at: string | null } | undefined;
    return Boolean(row?.completed_at);
  }

  /** Enrolled in the topic's course and its battle passed (see hasPassed). */
  function requireEligible(userId: number, topic: TopicRow, who: "self" | "opponent"): void {
    if (!isEnrolled(db, userId, topic.course_id)) {
      throw forbidden(who === "self" ? "Avval kursga yoziling" : "Bu foydalanuvchi kursingizda emas");
    }
    if (!hasPassed(userId, topic.id)) {
      throw new HttpError(
        403,
        who === "self" ? "TOPIC_NOT_PASSED" : "OPPONENT_NOT_READY",
        who === "self" ? "Duel uchun avval shu mavzu battle'idan o'ting" : "Raqib bu mavzu battle'idan hali o'tmagan",
      );
    }
  }

  const isPresent = (userId: number) => (presence.get(userId)?.size ?? 0) > 0;

  // ---- questions ------------------------------------------------------------------

  /** Make sure the topic's quiz pool exists (may call the generator once, then cached). */
  async function ensurePool(userId: number, topicId: number): Promise<void> {
    await quiz.getQuiz(userId, topicId);
  }

  function fallbackQuestions(topicId: number): GeneratedQuestion[] {
    const row = db.prepare("SELECT fallback_quiz_json FROM topics WHERE id = ?").get(topicId) as
      | { fallback_quiz_json: string | null }
      | undefined;
    if (!row?.fallback_quiz_json) return [];
    try {
      return sanitizeQuestions(JSON.parse(row.fallback_quiz_json));
    } catch {
      return [];
    }
  }

  /** The cached pool, topped up with fallback questions (no duplicates), sampled + shuffled. */
  function buildQuestions(topicId: number): StoredQuestion[] {
    const row = db.prepare("SELECT questions_json FROM quizzes WHERE topic_id = ?").get(topicId) as
      | { questions_json: string }
      | undefined;
    let pool: GeneratedQuestion[] = [];
    try {
      pool = row ? sanitizeQuestions(JSON.parse(row.questions_json)) : [];
    } catch {
      pool = [];
    }
    if (pool.length < DUEL_QUESTION_COUNT) {
      const key = (q: GeneratedQuestion) => q.question.trim().toLowerCase();
      const seen = new Set(pool.map(key));
      for (const q of shuffle(fallbackQuestions(topicId), rng)) {
        if (pool.length >= DUEL_QUESTION_COUNT) break;
        if (seen.has(key(q))) continue;
        seen.add(key(q));
        pool.push(q);
      }
    }
    if (pool.length === 0) throw new HttpError(503, "QUIZ_UNAVAILABLE", "Bu mavzu uchun savollar hozircha mavjud emas");
    return shuffle(pool, rng)
      .slice(0, DUEL_QUESTION_COUNT)
      .map((src) => {
        const perm = shuffle(
          src.options.map((_, i) => i),
          rng,
        );
        return {
          question: src.question,
          options: perm.map((i) => src.options[i]),
          correctIndex: perm.indexOf(src.correctIndex),
          explanation: src.explanation,
        };
      });
  }

  // ---- views ----------------------------------------------------------------------

  function questionView(m: Match): QuestionView | null {
    if (m.phase !== "question") return null;
    const q = m.questions[m.round];
    return {
      matchId: m.id,
      round: m.round,
      total: m.questions.length,
      question: q.question,
      options: [...q.options],
      timeLimitMs: TIME_PER_QUESTION_MS,
      elapsedMs: Math.max(0, nowMs() - m.issuedAt),
    };
  }

  function roundView(m: Match, r: RoundRecord): RoundResultView {
    const last = r.index >= m.questions.length - 1;
    return {
      matchId: m.id,
      round: r.index,
      correctIndex: r.correctIndex,
      explanation: m.questions[r.index].explanation,
      answers: m.players.map((p) => ({ userId: p.info.id, ...r.answers[p.info.id] })),
      scores: m.players.map((p) => ({ userId: p.info.id, score: p.score })),
      last,
      nextInMs: last ? null : REVEAL_MS,
    };
  }

  function matchView(m: Match, userId: number): MatchView {
    const mine = m.phase === "question" ? m.answers.get(userId) : undefined;
    return {
      matchId: m.id,
      topic: { id: m.topic.id, title: m.topic.title, courseId: m.topic.courseId },
      mode: m.mode,
      you: userId,
      players: m.players.map((p) => ({ ...p.info, score: p.score, correctCount: p.correct, connected: p.connected })),
      totalRounds: m.questions.length,
      timeLimitMs: TIME_PER_QUESTION_MS,
      revealMs: REVEAL_MS,
      round: m.round,
      phase: m.phase === "finished" ? "reveal" : m.phase,
      nextInMs: m.nextAt === null ? null : Math.max(0, m.nextAt - nowMs()),
      question: questionView(m),
      myAnswer: mine ? mine.choice : null,
      answeredUserIds: m.phase === "question" ? [...m.answers.keys()] : [],
      rounds: m.rounds.map((r) => roundView(m, r)),
    };
  }

  function inviteView(c: Challenge): InviteView | null {
    const from = playerInfo(c.fromId);
    let topic: TopicRow;
    try {
      topic = loadTopic(c.topicId);
    } catch {
      return null;
    }
    if (!from) return null;
    return {
      challengeId: c.id,
      from,
      topic: { id: topic.id, title: topic.title, courseId: topic.course_id },
      expiresInMs: Math.max(0, c.expiresAt - nowMs()),
    };
  }

  // ---- queue ----------------------------------------------------------------------

  function removeFromQueue(userId: number): QueueEntry | null {
    const entry = queuedBy.get(userId);
    if (!entry) return null;
    queuedBy.delete(userId);
    for (const t of entry.timers) stop(t);
    const list = queues.get(entry.topicId);
    if (list) {
      const rest = list.filter((e) => e !== entry);
      if (rest.length) queues.set(entry.topicId, rest);
      else queues.delete(entry.topicId);
    }
    return entry;
  }

  async function queue(userId: number, topicId: number) {
    const topic = loadTopic(topicId);
    requireEligible(userId, topic, "self");
    if (matchOf.has(userId)) throw alreadyInDuel();
    await ensurePool(userId, topicId);
    if (disposed) throw unavailable();
    if (matchOf.has(userId)) throw alreadyInDuel();
    // The duel screen was closed while the pool was loading.
    if (!isPresent(userId)) return { status: "cancelled" as const, topicId };

    removeFromQueue(userId);
    cancelOutgoing(userId);
    const opponent = (queues.get(topicId) ?? []).find((e) => e.userId !== userId);
    if (opponent) {
      removeFromQueue(opponent.userId);
      try {
        const match = startMatch(opponent.userId, userId, topic, "queue");
        return { status: "matched" as const, topicId, matchId: match.id };
      } catch (err) {
        send(opponent.userId, "duel:queue_expired", { topicId, reason: "error" });
        throw err;
      }
    }

    const entry: QueueEntry = { userId, topicId, joinedAt: nowMs(), botOffered: false, timers: [] };
    entry.timers.push(
      later(() => {
        if (queuedBy.get(userId) !== entry) return;
        entry.botOffered = true;
        send(userId, "duel:bot_offer", { topicId });
      }, QUEUE_BOT_OFFER_MS),
      later(() => {
        if (queuedBy.get(userId) !== entry) return;
        removeFromQueue(userId);
        send(userId, "duel:queue_expired", { topicId, reason: "timeout" });
      }, QUEUE_MAX_WAIT_MS),
    );
    queuedBy.set(userId, entry);
    queues.set(topicId, [...(queues.get(topicId) ?? []), entry]);
    return { status: "waiting" as const, topicId, botOfferInMs: QUEUE_BOT_OFFER_MS, maxWaitMs: QUEUE_MAX_WAIT_MS };
  }

  /** Leave the queue and withdraw an outgoing challenge. */
  function cancel(userId: number) {
    const left = removeFromQueue(userId);
    const withdrawn = cancelOutgoing(userId);
    return { left: Boolean(left), withdrawn };
  }

  // ---- challenges -----------------------------------------------------------------

  function dropChallenge(c: Challenge): void {
    stop(c.timer);
    challenges.delete(c.id);
  }

  function cancelOutgoing(userId: number): boolean {
    let any = false;
    for (const c of [...challenges.values()]) {
      if (c.fromId !== userId) continue;
      dropChallenge(c);
      send(c.toId, "duel:challenge_update", { challengeId: c.id, status: "cancelled" });
      any = true;
    }
    return any;
  }

  async function challenge(fromId: number, topicId: number, toId: number) {
    if (fromId === toId) throw badRequest("O'zingizni duelga chaqira olmaysiz");
    const topic = loadTopic(topicId);
    requireEligible(fromId, topic, "self");
    const to = playerInfo(toId);
    if (!to) throw notFound("Foydalanuvchi topilmadi");
    requireEligible(toId, topic, "opponent");
    if (matchOf.has(fromId)) throw alreadyInDuel();
    if (matchOf.has(toId)) throw opponentBusy();
    await ensurePool(fromId, topicId);
    if (disposed) throw unavailable();
    if (matchOf.has(fromId)) throw alreadyInDuel();
    if (!isPresent(fromId)) return { status: "cancelled" as const };

    removeFromQueue(fromId);
    cancelOutgoing(fromId);
    const c: Challenge = {
      id: randomUUID(),
      fromId,
      toId,
      topicId,
      expiresAt: nowMs() + CHALLENGE_TTL_MS,
      timer: null,
    };
    c.timer = later(() => {
      if (challenges.get(c.id) !== c) return;
      challenges.delete(c.id);
      send(c.fromId, "duel:challenge_update", { challengeId: c.id, status: "expired" });
      send(c.toId, "duel:challenge_update", { challengeId: c.id, status: "expired" });
    }, CHALLENGE_TTL_MS);
    challenges.set(c.id, c);
    const invite = inviteView(c);
    send(toId, "duel:invite", invite);
    // Also reaches the notifications bell on any page.
    try {
      createNotification(ctx, toId, {
        kind: "duel_challenge",
        title: `${invite?.from.displayName ?? "Kursdosh"} sizni duelga chaqirdi`,
        body: topic.title,
        link: `/duel?topic=${topic.id}`,
      });
    } catch (err) {
      console.error("[duel] challenge notification failed:", err);
    }
    return { status: "sent" as const, challengeId: c.id, to, expiresInMs: CHALLENGE_TTL_MS };
  }

  async function respond(userId: number, challengeId: string, accept: boolean) {
    const c = challenges.get(challengeId);
    if (!c || c.toId !== userId || nowMs() >= c.expiresAt) throw challengeGone();
    if (!accept) {
      dropChallenge(c);
      send(c.fromId, "duel:challenge_update", { challengeId, status: "declined" });
      return { status: "declined" as const };
    }
    if (matchOf.has(userId)) throw alreadyInDuel();
    if (matchOf.has(c.fromId)) {
      dropChallenge(c);
      throw opponentBusy();
    }
    const topic = loadTopic(c.topicId);
    requireEligible(userId, topic, "self");
    requireEligible(c.fromId, topic, "opponent");
    await ensurePool(userId, c.topicId);
    if (disposed) throw unavailable();
    if (challenges.get(challengeId) !== c || nowMs() >= c.expiresAt) throw challengeGone();
    if (matchOf.has(userId)) throw alreadyInDuel();
    if (matchOf.has(c.fromId)) throw opponentBusy();
    dropChallenge(c);
    removeFromQueue(userId);
    removeFromQueue(c.fromId);
    cancelOutgoing(userId);
    const match = startMatch(c.fromId, userId, topic, "challenge");
    send(c.fromId, "duel:challenge_update", { challengeId, status: "accepted", matchId: match.id });
    return { status: "accepted" as const, matchId: match.id };
  }

  // ---- match lifecycle ------------------------------------------------------------

  function newPlayer(userId: number): MatchPlayer {
    const info = playerInfo(userId);
    if (!info) throw notFound("Foydalanuvchi topilmadi");
    return { info, score: 0, correct: 0, connected: isPresent(userId), graceTimer: null, graceUntil: null };
  }

  function startMatch(aId: number, bId: number, topic: TopicRow, mode: DuelMode): Match {
    const questions = buildQuestions(topic.id);
    const m: Match = {
      id: randomUUID(),
      topic: { id: topic.id, courseId: topic.course_id, title: topic.title },
      mode,
      players: [newPlayer(aId), newPlayer(bId)],
      questions,
      round: 0,
      phase: "intro",
      issuedAt: 0,
      nextAt: nowMs() + INTRO_MS,
      answers: new Map(),
      rounds: [],
      timer: null,
      startedAt: ctx.now(),
    };
    for (const p of m.players) {
      removeFromQueue(p.info.id);
      cancelOutgoing(p.info.id);
      matchOf.set(p.info.id, m);
    }
    matches.set(m.id, m);
    m.timer = later(() => issue(m, 0), INTRO_MS);
    for (const p of m.players) {
      send(p.info.id, "duel:matched", matchView(m, p.info.id));
      // Matched while their duel screen was gone: the disconnect grace starts now.
      if (!p.connected) startGrace(m, p);
    }
    return m;
  }

  function issue(m: Match, index: number): void {
    if (m.phase === "finished") return;
    m.round = index;
    m.phase = "question";
    m.issuedAt = nowMs();
    m.nextAt = null;
    m.answers = new Map();
    const view = questionView(m)!;
    for (const p of m.players) send(p.info.id, "duel:question", view);
    m.timer = later(() => closeRound(m), TIME_PER_QUESTION_MS + ANSWER_GRACE_MS);
  }

  function answer(userId: number, matchId: string, round: number, choice: number) {
    const m = matchOf.get(userId);
    if (!m || m.id !== matchId) throw notInMatch();
    if (m.phase !== "question") throw roundClosed();
    if (round !== m.round) throw wrongRound(m.round);
    if (m.answers.has(userId)) throw alreadyAnswered();
    const q = m.questions[m.round];
    if (!Number.isInteger(choice) || choice < 0 || choice >= q.options.length) throw badRequest("Noto'g'ri javob");
    const elapsedMs = Math.max(0, nowMs() - m.issuedAt);
    if (elapsedMs > TIME_PER_QUESTION_MS + ANSWER_GRACE_MS) {
      closeRound(m);
      throw roundClosed();
    }
    const timeMs = Math.min(elapsedMs, TIME_PER_QUESTION_MS);
    const correct = choice === q.correctIndex;
    m.answers.set(userId, { choice, correct, timeMs, points: roundPoints(correct, timeMs) });
    // Only *that* the player answered: never what, never whether it was right.
    for (const p of m.players) send(p.info.id, "duel:answered", { matchId: m.id, round: m.round, userId });
    if (m.players.every((p) => m.answers.has(p.info.id))) closeRound(m);
    return { accepted: true, round };
  }

  function closeRound(m: Match): void {
    if (m.phase !== "question") return;
    stop(m.timer);
    m.timer = null;
    const q = m.questions[m.round];
    const rec: RoundRecord = { index: m.round, correctIndex: q.correctIndex, answers: {} };
    for (const p of m.players) {
      const a = m.answers.get(p.info.id) ?? { choice: null, correct: false, timeMs: TIME_PER_QUESTION_MS, points: 0 };
      rec.answers[p.info.id] = a;
      p.score += a.points;
      if (a.correct) p.correct += 1;
    }
    m.rounds.push(rec);
    m.answers = new Map();
    const last = m.round >= m.questions.length - 1;
    m.phase = "reveal";
    m.nextAt = last ? null : nowMs() + REVEAL_MS;
    const view = roundView(m, rec);
    for (const p of m.players) send(p.info.id, "duel:round_result", view);
    if (last) {
      finish(m, "completed", null);
      return;
    }
    const next = m.round + 1;
    m.timer = later(() => issue(m, next), REVEAL_MS);
  }

  function forfeit(userId: number, matchId: string) {
    const m = matchOf.get(userId);
    if (!m || m.id !== matchId) throw notInMatch();
    finish(m, "forfeit", userId);
    return { forfeited: true };
  }

  /** Whether the duel (as decided so far) may pay its winner; null = yes. */
  function coinBlock(m: Match, reason: EndReason, winnerId: number, loserId: number, day: string): CoinNote {
    if (reason === "forfeit" && m.rounds.length < FORFEIT_MIN_ROUNDS_FOR_COINS) return "forfeit_early";
    const daily = (
      db
        .prepare("SELECT COUNT(*) AS n FROM coin_transactions WHERE user_id = ? AND reason = 'duel_win' AND day = ?")
        .get(winnerId, day) as { n: number }
    ).n;
    if (daily >= DUEL_DAILY_WIN_AWARDS) return "daily_cap";
    const pair = (
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM duels
            WHERE day = ? AND player1_coins + player2_coins > 0
              AND ((player1_id = ? AND player2_id = ?) OR (player1_id = ? AND player2_id = ?))`,
        )
        .get(day, winnerId, loserId, loserId, winnerId) as { n: number }
    ).n;
    if (pair >= DUEL_PAIR_DAILY_AWARDS) return "pair_cap";
    return null;
  }

  function finish(m: Match, reason: EndReason, forfeiterId: number | null): void {
    if (m.phase === "finished") return;
    m.phase = "finished";
    m.nextAt = null;
    stop(m.timer);
    m.timer = null;
    for (const p of m.players) {
      stop(p.graceTimer);
      p.graceTimer = null;
      if (matchOf.get(p.info.id) === m) matchOf.delete(p.info.id);
    }
    matches.delete(m.id);

    const [a, b] = m.players;
    let winnerId: number | null = null;
    if (reason === "forfeit") winnerId = forfeiterId === a.info.id ? b.info.id : a.info.id;
    else if (reason === "completed") winnerId = a.score > b.score ? a.info.id : b.score > a.score ? b.info.id : null;

    const now = ctx.now();
    const day = dayKey(now);
    const coins = new Map<number, number>();
    let coinNote: CoinNote = null;
    let duelId: number | null = null;
    try {
      duelId = tx(db, () => {
        if (winnerId !== null) {
          const loserId = winnerId === a.info.id ? b.info.id : a.info.id;
          coinNote = coinBlock(m, reason, winnerId, loserId, day);
          if (coinNote === null) {
            awardCoins(db, winnerId, DUEL_WIN_COINS, "duel_win", now, day);
            coins.set(winnerId, DUEL_WIN_COINS);
          }
        }
        const id = Number(
          db
            .prepare(
              `INSERT INTO duels (topic_id, mode, player1_id, player2_id, player1_score, player2_score,
                                  player1_correct, player2_correct, player1_coins, player2_coins, winner_id,
                                  end_reason, forfeit_user_id, rounds_played, rounds_json, day, started_at, ended_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              m.topic.id,
              m.mode,
              a.info.id,
              b.info.id,
              a.score,
              b.score,
              a.correct,
              b.correct,
              coins.get(a.info.id) ?? 0,
              coins.get(b.info.id) ?? 0,
              winnerId,
              reason,
              forfeiterId,
              m.rounds.length,
              JSON.stringify(m.rounds),
              day,
              m.startedAt.toISOString(),
              now.toISOString(),
            ).lastInsertRowid,
        );
        if (winnerId !== null && coins.has(winnerId)) onCoinsChanged(ctx, winnerId);
        return id;
      });
    } catch (err) {
      console.error("[duel] persisting duel failed:", err);
      coins.clear();
      coinNote = null;
    }

    // After commit: quests / leagues. A forfeit win counts only after enough rounds.
    if (duelId !== null && reason !== "abandoned") {
      const counts = reason === "completed" || m.rounds.length >= FORFEIT_MIN_ROUNDS_FOR_COINS;
      for (const p of m.players) {
        if (!counts || p.info.id === forfeiterId) continue;
        emitLearning(p.info.id, "duel_finished", m.topic.courseId);
        if (p.info.id === winnerId) emitLearning(p.info.id, "duel_won", m.topic.courseId);
      }
    }

    for (const p of m.players) {
      const view: FinishedView = {
        matchId: m.id,
        topic: { id: m.topic.id, title: m.topic.title, courseId: m.topic.courseId },
        duelId,
        reason,
        winnerId,
        forfeitUserId: forfeiterId,
        you: p.info.id,
        players: m.players.map((x) => ({
          ...x.info,
          score: x.score,
          correctCount: x.correct,
          coins: coins.get(x.info.id) ?? 0,
        })),
        coinsAwarded: coins.get(p.info.id) ?? 0,
        coinNote: p.info.id === winnerId ? coinNote : null,
        review: m.rounds.map((r) => {
          const q = m.questions[r.index];
          return {
            question: q.question,
            options: [...q.options],
            correctIndex: r.correctIndex,
            explanation: q.explanation,
            answers: m.players.map((x) => {
              const ans = r.answers[x.info.id];
              return { userId: x.info.id, choice: ans.choice, correct: ans.correct, points: ans.points };
            }),
          };
        }),
      };
      send(p.info.id, "duel:finished", view);
    }
  }

  function emitLearning(userId: number, kind: LearningEventKind, courseId: number): void {
    try {
      ctx.bus.emit("learning:event", { userId, kind, courseId });
    } catch (err) {
      console.error("[duel] learning:event listener failed:", err);
    }
  }

  // ---- presence (duel screen sockets) ----------------------------------------------

  function startGrace(m: Match, p: MatchPlayer): void {
    stop(p.graceTimer);
    p.graceUntil = nowMs() + DISCONNECT_GRACE_MS;
    p.graceTimer = later(() => {
      p.graceTimer = null;
      if (m.phase === "finished" || p.connected) return;
      const other = m.players.find((x) => x !== p)!;
      // Both gone: nobody wins, nobody is paid.
      finish(m, other.connected ? "forfeit" : "abandoned", other.connected ? p.info.id : null);
    }, DISCONNECT_GRACE_MS);
    for (const x of m.players) {
      if (x === p) continue;
      send(x.info.id, "duel:opponent_status", {
        matchId: m.id,
        userId: p.info.id,
        connected: false,
        graceMs: DISCONNECT_GRACE_MS,
      });
    }
  }

  function join(userId: number, socketId: string): void {
    let set = presence.get(userId);
    if (!set) {
      set = new Set();
      presence.set(userId, set);
    }
    set.add(socketId);
    const m = matchOf.get(userId);
    if (!m) return;
    const p = m.players.find((x) => x.info.id === userId)!;
    if (p.connected) return;
    p.connected = true;
    p.graceUntil = null;
    stop(p.graceTimer);
    p.graceTimer = null;
    for (const x of m.players) {
      if (x !== p) send(x.info.id, "duel:opponent_status", { matchId: m.id, userId, connected: true, graceMs: null });
    }
  }

  function leave(userId: number, socketId: string): void {
    const set = presence.get(userId);
    if (!set || !set.delete(socketId)) return;
    if (set.size > 0) return;
    presence.delete(userId);
    removeFromQueue(userId);
    cancelOutgoing(userId);
    const m = matchOf.get(userId);
    if (!m) return;
    const p = m.players.find((x) => x.info.id === userId)!;
    if (!p.connected) return;
    p.connected = false;
    startGrace(m, p);
  }

  /** Everything the duel screen needs after (re)connecting. */
  function snapshot(userId: number) {
    const q = queuedBy.get(userId);
    const outgoing = [...challenges.values()].find((c) => c.fromId === userId) ?? null;
    const m = matchOf.get(userId);
    return {
      queue: q
        ? { topicId: q.topicId, waitedMs: Math.max(0, nowMs() - q.joinedAt), botOffered: q.botOffered }
        : null,
      outgoing: outgoing
        ? {
            challengeId: outgoing.id,
            topicId: outgoing.topicId,
            to: playerInfo(outgoing.toId),
            expiresInMs: Math.max(0, outgoing.expiresAt - nowMs()),
          }
        : null,
      incoming: [...challenges.values()]
        .filter((c) => c.toId === userId && c.expiresAt > nowMs())
        .map(inviteView)
        .filter((v): v is InviteView => v !== null),
      match: m ? matchView(m, userId) : null,
    };
  }

  // ---- counts (REST) --------------------------------------------------------------

  function topicCounts(topicId: number): { waiting: number; playing: number } {
    let playing = 0;
    for (const m of matches.values()) if (m.topic.id === topicId) playing += 2;
    return { waiting: queues.get(topicId)?.length ?? 0, playing };
  }

  function isBusy(userId: number): boolean {
    return matchOf.has(userId);
  }

  function setTransport(t: DuelTransport): void {
    transport = t;
  }

  function dispose(): void {
    disposed = true;
    for (const t of timers) sched().clear(t);
    timers.clear();
    presence.clear();
    queues.clear();
    queuedBy.clear();
    challenges.clear();
    matches.clear();
    matchOf.clear();
  }

  return {
    queue,
    cancel,
    challenge,
    respond,
    answer,
    forfeit,
    join,
    leave,
    snapshot,
    topicCounts,
    isPresent,
    isBusy,
    setTransport,
    dispose,
  };
}

// ---------------------------------------------------------------- one engine per app context

const engines = new WeakMap<AppContext, DuelEngine>();

export function getDuelEngine(ctx: AppContext): DuelEngine {
  let e = engines.get(ctx);
  if (!e) {
    e = createDuelEngine(ctx);
    engines.set(ctx, e);
  }
  return e;
}

export function disposeDuelEngine(ctx: AppContext): void {
  engines.get(ctx)?.dispose();
  engines.delete(ctx);
}

// ---------------------------------------------------------------- history (REST)

interface DuelRow {
  id: number;
  topic_id: number;
  topic_title: string;
  course_id: number;
  mode: DuelMode;
  player1_id: number;
  player2_id: number;
  player1_score: number;
  player2_score: number;
  player1_correct: number;
  player2_correct: number;
  player1_coins: number;
  player2_coins: number;
  winner_id: number | null;
  end_reason: EndReason;
  forfeit_user_id: number | null;
  rounds_played: number;
  ended_at: string;
  p1_name: string;
  p2_name: string;
}

export function myDuels(ctx: AppContext, userId: number, limit = 20) {
  const { db } = ctx;
  const stats = db
    .prepare(
      `SELECT COUNT(*) AS played,
              COALESCE(SUM(CASE WHEN winner_id = ? THEN 1 ELSE 0 END), 0) AS wins,
              COALESCE(SUM(CASE WHEN winner_id IS NOT NULL AND winner_id <> ? THEN 1 ELSE 0 END), 0) AS losses,
              COALESCE(SUM(CASE WHEN winner_id IS NULL THEN 1 ELSE 0 END), 0) AS draws
         FROM duels WHERE player1_id = ? OR player2_id = ?`,
    )
    .get(userId, userId, userId, userId) as { played: number; wins: number; losses: number; draws: number };
  const today = dayKey(ctx.now());
  const rewardedToday = (
    db
      .prepare("SELECT COUNT(*) AS n FROM coin_transactions WHERE user_id = ? AND reason = 'duel_win' AND day = ?")
      .get(userId, today) as { n: number }
  ).n;
  const rows = db
    .prepare(
      `SELECT d.*, t.title AS topic_title, t.course_id, u1.display_name AS p1_name, u2.display_name AS p2_name
         FROM duels d
         JOIN topics t ON t.id = d.topic_id
         JOIN users u1 ON u1.id = d.player1_id
         JOIN users u2 ON u2.id = d.player2_id
        WHERE d.player1_id = ? OR d.player2_id = ?
        ORDER BY d.id DESC LIMIT ?`,
    )
    .all(userId, userId, limit) as unknown as DuelRow[];
  const recent = rows.map((r) => {
    const me1 = r.player1_id === userId;
    return {
      id: r.id,
      topic: { id: r.topic_id, title: r.topic_title, courseId: r.course_id },
      mode: r.mode,
      opponent: { id: me1 ? r.player2_id : r.player1_id, displayName: me1 ? r.p2_name : r.p1_name },
      myScore: me1 ? r.player1_score : r.player2_score,
      opponentScore: me1 ? r.player2_score : r.player1_score,
      myCorrect: me1 ? r.player1_correct : r.player2_correct,
      opponentCorrect: me1 ? r.player2_correct : r.player1_correct,
      outcome: r.winner_id === null ? ("draw" as const) : r.winner_id === userId ? ("win" as const) : ("lose" as const),
      reason: r.end_reason,
      forfeitedByMe: r.forfeit_user_id === userId,
      coins: me1 ? r.player1_coins : r.player2_coins,
      roundsPlayed: r.rounds_played,
      endedAt: r.ended_at,
    };
  });
  return {
    stats: { ...stats, rewardedWinsToday: rewardedToday, dailyRewardCap: DUEL_DAILY_WIN_AWARDS, winCoins: DUEL_WIN_COINS },
    recent,
  };
}
