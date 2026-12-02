import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { Server } from "socket.io";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import type { GeneratedQuestion, LearningEvent } from "../src/context.ts";
import { seedAiAgentsCourse } from "../src/db/seed-ai-agents.ts";
import { HttpError } from "../src/lib/errors.ts";
import { roundPoints, seededRng } from "../src/modules/battle/bot.ts";
import { setAchievementsEnabled } from "../src/modules/achievements/service.ts";
import { attachCommunitySocket } from "../src/modules/community/socket.ts";
import {
  CHALLENGE_TTL_MS,
  DISCONNECT_GRACE_MS,
  DUEL_DAILY_WIN_AWARDS,
  DUEL_WIN_COINS,
  INTRO_MS,
  QUEUE_BOT_OFFER_MS,
  REVEAL_MS,
  getDuelEngine,
  setDuelRng,
  setDuelScheduler,
  type DuelEngine,
  type FinishedView,
  type MatchView,
  type QuestionView,
  type RoundResultView,
  type Scheduler,
} from "../src/modules/duel/service.ts";
import { advance, auth, makeTestEnv, registerUser, type TestEnv } from "./helpers.ts";

// ---------------------------------------------------------------- harness

interface Fake {
  scheduler: Scheduler;
  /** Move the test clock forward, firing due timers in order (each at its own due time). */
  tick: (ms: number) => void;
}

function fakeTimers(env: TestEnv): Fake {
  let seq = 0;
  const pending = new Map<number, { at: number; fn: () => void }>();
  return {
    scheduler: {
      set(fn, ms) {
        const id = ++seq;
        pending.set(id, { at: env.clock.now.getTime() + ms, fn });
        return id;
      },
      clear(h) {
        pending.delete(h as number);
      },
    },
    tick(ms) {
      const target = env.clock.now.getTime() + ms;
      for (;;) {
        let next: [number, { at: number; fn: () => void }] | null = null;
        for (const e of pending) {
          if (e[1].at > target) continue;
          if (!next || e[1].at < next[1].at || (e[1].at === next[1].at && e[0] < next[0])) next = e;
        }
        if (!next) break;
        pending.delete(next[0]);
        env.clock.now = new Date(Math.max(env.clock.now.getTime(), next[1].at));
        next[1].fn();
      }
      env.clock.now = new Date(target);
    },
  };
}

interface Sent {
  userId: number;
  event: string;
  payload: unknown;
}

interface Setup {
  env: TestEnv;
  courseId: number;
  topicId: number;
  topicIds: number[];
  fake: Fake;
  engine: DuelEngine;
  sent: Sent[];
  learning: LearningEvent[];
}

function setup(): Setup {
  const env = makeTestEnv();
  setAchievementsEnabled(env.ctx, false);
  const fake = fakeTimers(env);
  setDuelScheduler(env.ctx, fake.scheduler);
  setDuelRng(env.ctx, seededRng(7));
  const courseId = seedAiAgentsCourse(env.ctx.db, env.clock.now);
  const topicIds = (
    env.ctx.db.prepare("SELECT id FROM topics WHERE course_id = ? ORDER BY position").all(courseId) as Array<{
      id: number;
    }>
  ).map((r) => r.id);
  const engine = getDuelEngine(env.ctx);
  const sent: Sent[] = [];
  engine.setTransport({ emit: (userId, event, payload) => sent.push({ userId, event, payload }) });
  const learning: LearningEvent[] = [];
  env.ctx.bus.on("learning:event", (e: LearningEvent) => {
    if (e.kind.startsWith("duel_")) learning.push(e);
  });
  return { env, courseId, topicId: topicIds[0], topicIds, fake, engine, sent, learning };
}

/** Enrolled user that opened the topic and watched its video; present on the duel screen. */
async function learner(s: Setup, topicId = s.topicId, present = true) {
  const user = await registerUser(s.env);
  await request(s.env.app).post(`/api/courses/${s.courseId}/enroll`).set(auth(user.token)).expect(201);
  await request(s.env.app).get(`/api/courses/${s.courseId}/topics/${topicId}`).set(auth(user.token)).expect(200);
  const { duration_sec } = s.env.ctx.db.prepare("SELECT duration_sec FROM topics WHERE id = ?").get(topicId) as {
    duration_sec: number;
  };
  advance(s.env, Math.ceil(duration_sec * 0.6));
  await request(s.env.app).post(`/api/topics/${topicId}/watched`).set(auth(user.token)).expect(200);
  // Duels only open on topics whose battle is passed (they reveal answers each round).
  s.env.ctx.db
    .prepare("INSERT INTO topic_progress (user_id, topic_id, best_score, completed_at) VALUES (?, ?, 100, ?)")
    .run(user.id, topicId, s.env.clock.now.toISOString());
  if (present) s.engine.join(user.id, `sock-${user.id}`);
  return user;
}

function eventsFor<T>(s: Setup, userId: number, event: string): T[] {
  return s.sent.filter((e) => e.userId === userId && e.event === event).map((e) => e.payload as T);
}
function lastFor<T>(s: Setup, userId: number, event: string): T | undefined {
  const all = eventsFor<T>(s, userId, event);
  return all[all.length - 1];
}

/** Server-side answer key for a shown question, read from the DB pool (never from the API). */
function correctFor(s: Setup, q: QuestionView, topicId = s.topicId): number {
  const row = s.env.ctx.db.prepare("SELECT questions_json FROM quizzes WHERE topic_id = ?").get(topicId) as {
    questions_json: string;
  };
  const pool = JSON.parse(row.questions_json) as GeneratedQuestion[];
  const src = pool.find((p) => p.question === q.question) ?? (() => {
    const fb = s.env.ctx.db.prepare("SELECT fallback_quiz_json FROM topics WHERE id = ?").get(topicId) as {
      fallback_quiz_json: string;
    };
    return (JSON.parse(fb.fallback_quiz_json) as GeneratedQuestion[]).find((p) => p.question === q.question);
  })();
  assert.ok(src, "question not in pool");
  return q.options.indexOf(src.options[src.correctIndex]);
}

function assertNoAnswerLeak(payload: unknown) {
  const str = JSON.stringify(payload);
  assert.equal(str.includes("correctIndex"), false, "correctIndex leaked");
  assert.equal(str.includes("explanation"), false, "explanation leaked");
  assert.equal(str.includes('"correct"'), false, "correctness leaked");
}

function expectError(fn: () => unknown, code: string) {
  assert.throws(fn, (err: unknown) => err instanceof HttpError && err.code === code);
}
async function expectReject(p: Promise<unknown>, code: string) {
  await assert.rejects(p, (err: unknown) => err instanceof HttpError && err.code === code);
}

/** Queue a and b on the topic, return the match id once the intro is over (question 0 issued). */
async function matchUp(s: Setup, a: { id: number }, b: { id: number }, topicId = s.topicId): Promise<string> {
  const first = await s.engine.queue(a.id, topicId);
  assert.equal(first.status, "waiting");
  const second = await s.engine.queue(b.id, topicId);
  assert.equal(second.status, "matched");
  const matchId = (second as { matchId: string }).matchId;
  s.fake.tick(INTRO_MS);
  return matchId;
}

function currentQuestion(s: Setup, userId: number): QuestionView {
  const q = lastFor<QuestionView>(s, userId, "duel:question");
  assert.ok(q, "no question issued");
  return q;
}

/** Play every remaining round; `pickA/B` choose from the correct index (null = don't answer). */
function playOut(
  s: Setup,
  matchId: string,
  a: { id: number },
  b: { id: number },
  pickA: (correct: number) => number | null,
  pickB: (correct: number) => number | null,
  thinkMs = 1000,
): FinishedView {
  for (;;) {
    const q = currentQuestion(s, a.id);
    const key = correctFor(s, q);
    s.fake.tick(thinkMs);
    const ca = pickA(key);
    const cb = pickB(key);
    if (ca !== null) s.engine.answer(a.id, matchId, q.round, ca);
    if (cb !== null) s.engine.answer(b.id, matchId, q.round, cb);
    if (ca === null || cb === null) s.fake.tick(22_000);
    const fin = eventsFor<FinishedView>(s, a.id, "duel:finished").find((f) => f.matchId === matchId);
    if (fin) return fin;
    s.fake.tick(REVEAL_MS);
  }
}

const wrong = (c: number) => (c + 1) % 4;

// ---------------------------------------------------------------- matchmaking

test("matchmaking: two learners on the same topic are paired; same question for both, no answers", async () => {
  const s = setup();
  const a = await learner(s);
  const b = await learner(s);

  const wait = await s.engine.queue(a.id, s.topicId);
  assert.deepEqual(wait, {
    status: "waiting",
    topicId: s.topicId,
    botOfferInMs: QUEUE_BOT_OFFER_MS,
    maxWaitMs: 120_000,
  });
  // Online counts reflect the queue.
  const online = await request(s.env.app).get(`/api/courses/${s.courseId}/duels/online`).set(auth(a.token)).expect(200);
  assert.deepEqual(online.body.topics.find((t: { topicId: number }) => t.topicId === s.topicId), {
    topicId: s.topicId,
    waiting: 1,
    playing: 0,
  });
  assert.equal(online.body.totalWaiting, 1);

  const res = await s.engine.queue(b.id, s.topicId);
  assert.equal(res.status, "matched");
  const ma = lastFor<MatchView>(s, a.id, "duel:matched")!;
  const mb = lastFor<MatchView>(s, b.id, "duel:matched")!;
  assert.equal(ma.matchId, mb.matchId);
  assert.equal(ma.you, a.id);
  assert.equal(mb.you, b.id);
  assert.deepEqual(
    ma.players.map((p) => p.id),
    [a.id, b.id],
  );
  assert.equal(ma.phase, "intro");
  assert.equal(ma.question, null);
  assert.equal(ma.totalRounds, 5);

  const counts = await request(s.env.app).get(`/api/courses/${s.courseId}/duels/online`).set(auth(a.token)).expect(200);
  assert.equal(counts.body.totalWaiting, 0);
  assert.equal(counts.body.totalPlaying, 2);

  // Nothing before the intro ends.
  s.fake.tick(INTRO_MS - 1);
  assert.equal(eventsFor(s, a.id, "duel:question").length, 0);
  s.fake.tick(1);
  const qa = currentQuestion(s, a.id);
  const qb = currentQuestion(s, b.id);
  assert.deepEqual(qa, qb);
  assert.equal(qa.round, 0);
  assert.equal(qa.options.length, 4);
  assert.equal(qa.elapsedMs, 0);
  assertNoAnswerLeak(qa);
  assertNoAnswerLeak(ma);

  // Already in a duel: cannot queue again.
  await expectReject(s.engine.queue(a.id, s.topicId), "ALREADY_IN_DUEL");
});

test("queue: same user never matches self; topics are separate; bot offer after 20 s; cancel", async () => {
  const s = setup();
  const a = await learner(s);
  const b = await learner(s, s.topicIds[1]);
  s.engine.join(a.id, "second-tab");

  assert.equal((await s.engine.queue(a.id, s.topicId)).status, "waiting");
  assert.equal((await s.engine.queue(a.id, s.topicId)).status, "waiting"); // second tab re-queues
  assert.equal((await s.engine.queue(b.id, s.topicIds[1])).status, "waiting"); // other topic
  assert.equal(s.engine.topicCounts(s.topicId).waiting, 1);

  s.fake.tick(QUEUE_BOT_OFFER_MS - 1);
  assert.equal(eventsFor(s, a.id, "duel:bot_offer").length, 0);
  s.fake.tick(1);
  assert.deepEqual(eventsFor(s, a.id, "duel:bot_offer"), [{ topicId: s.topicId }]);
  assert.equal(s.engine.snapshot(a.id).queue?.botOffered, true);

  assert.deepEqual(s.engine.cancel(a.id), { left: true, withdrawn: false });
  assert.equal(s.engine.topicCounts(s.topicId).waiting, 0);
  assert.equal(s.engine.snapshot(a.id).queue, null);

  // Leaving the duel screen (all duel sockets gone) also leaves the queue.
  s.engine.leave(b.id, `sock-${b.id}`);
  assert.equal(s.engine.topicCounts(s.topicIds[1]).waiting, 0);

  // Max wait.
  await s.engine.queue(a.id, s.topicId);
  s.fake.tick(120_000);
  assert.deepEqual(lastFor(s, a.id, "duel:queue_expired"), { topicId: s.topicId, reason: "timeout" });
  assert.equal(s.engine.topicCounts(s.topicId).waiting, 0);
});

test("queue: unenrolled and not-passed learners are rejected; REST counts require enrollment", async () => {
  const s = setup();
  const outsider = await registerUser(s.env);
  s.engine.join(outsider.id, "x");
  await expectReject(s.engine.queue(outsider.id, s.topicId), "FORBIDDEN");
  await expectReject(s.engine.queue(outsider.id, 999_999), "NOT_FOUND");
  await request(s.env.app).get(`/api/courses/${s.courseId}/duels/online`).set(auth(outsider.token)).expect(403);
  await request(s.env.app).get(`/api/courses/${s.courseId}/duels/online`).expect(401);
  await request(s.env.app).get(`/api/topics/${s.topicId}/duels/opponents`).set(auth(outsider.token)).expect(403);

  await request(s.env.app).post(`/api/courses/${s.courseId}/enroll`).set(auth(outsider.token)).expect(201);
  await expectReject(s.engine.queue(outsider.id, s.topicId), "TOPIC_NOT_PASSED");
  assert.equal(s.engine.topicCounts(s.topicId).waiting, 0);

  // Lobby topics: only enrolled courses, `ready` mirrors the watched gate.
  const ready = await learner(s);
  await s.engine.queue(ready.id, s.topicId);
  const mine = await request(s.env.app).get(`/api/duels/topics?course=${s.courseId}`).set(auth(outsider.token)).expect(200);
  assert.equal(mine.body.topics.length, s.topicIds.length);
  assert.deepEqual(mine.body.topics[0], {
    id: s.topicId,
    title: mine.body.topics[0].title,
    position: mine.body.topics[0].position,
    courseId: s.courseId,
    courseTitle: mine.body.topics[0].courseTitle,
    ready: false,
    waiting: 1,
    playing: 0,
  });
  const theirs = await request(s.env.app).get("/api/duels/topics").set(auth(ready.token)).expect(200);
  assert.equal(theirs.body.topics.find((t: { id: number }) => t.id === s.topicId).ready, true);
});

// ---------------------------------------------------------------- rounds

test("answers stay hidden until the round closes; scoring uses server time", async () => {
  const s = setup();
  const a = await learner(s);
  const b = await learner(s);
  const matchId = await matchUp(s, a, b);
  const q = currentQuestion(s, a.id);
  const key = correctFor(s, q);

  s.fake.tick(2000);
  const ack = s.engine.answer(a.id, matchId, 0, key);
  assert.deepEqual(ack, { accepted: true, round: 0 });
  // Both sides learn only *that* A answered.
  assert.deepEqual(lastFor(s, b.id, "duel:answered"), { matchId, round: 0, userId: a.id });
  for (const e of s.sent) assertNoAnswerLeak(e.payload);
  assert.equal(eventsFor(s, b.id, "duel:round_result").length, 0);
  // Resume snapshot: my own choice only.
  const snapB = s.engine.snapshot(b.id).match!;
  assert.equal(snapB.myAnswer, null);
  assert.deepEqual(snapB.answeredUserIds, [a.id]);
  assertNoAnswerLeak(snapB);
  assert.equal(s.engine.snapshot(a.id).match!.myAnswer, key);

  s.fake.tick(8000); // B answers at 10 s
  s.engine.answer(b.id, matchId, 0, key);
  const r = lastFor<RoundResultView>(s, a.id, "duel:round_result")!;
  assert.deepEqual(lastFor(s, b.id, "duel:round_result"), r);
  assert.equal(r.correctIndex, key);
  assert.equal(r.last, false);
  assert.equal(r.nextInMs, REVEAL_MS);
  const byUser = new Map(r.answers.map((x) => [x.userId, x]));
  assert.deepEqual(byUser.get(a.id), { userId: a.id, choice: key, correct: true, timeMs: 2000, points: 145 });
  assert.deepEqual(byUser.get(b.id), { userId: b.id, choice: key, correct: true, timeMs: 10000, points: 125 });
  assert.equal(roundPoints(true, 2000), 145);
  assert.deepEqual(r.scores, [
    { userId: a.id, score: 145 },
    { userId: b.id, score: 125 },
  ]);

  // Next question after the reveal pause; a wrong answer scores 0; no answer times out.
  s.fake.tick(REVEAL_MS);
  const q1 = currentQuestion(s, a.id);
  assert.equal(q1.round, 1);
  s.fake.tick(500);
  s.engine.answer(a.id, matchId, 1, wrong(correctFor(s, q1)));
  s.fake.tick(21_499); // 21.999 s: still open (grace)
  assert.equal(eventsFor(s, a.id, "duel:round_result").length, 1);
  s.fake.tick(1);
  const r1 = lastFor<RoundResultView>(s, a.id, "duel:round_result")!;
  assert.equal(r1.round, 1);
  const r1b = new Map(r1.answers.map((x) => [x.userId, x]));
  assert.deepEqual(r1b.get(a.id), { userId: a.id, choice: wrong(r1.correctIndex), correct: false, timeMs: 500, points: 0 });
  assert.deepEqual(r1b.get(b.id), { userId: b.id, choice: null, correct: false, timeMs: 20000, points: 0 });
});

test("answers: double answer, wrong round, closed round and cross-match answers are rejected", async () => {
  const s = setup();
  const [a, b, c, d] = [await learner(s), await learner(s), await learner(s), await learner(s)];
  const outsider = await learner(s);
  const m1 = await matchUp(s, a, b);
  // Second match on the same topic.
  const m2 = await (async () => {
    assert.equal((await s.engine.queue(c.id, s.topicId)).status, "waiting");
    const r = await s.engine.queue(d.id, s.topicId);
    return (r as { matchId: string }).matchId;
  })();
  assert.notEqual(m1, m2);

  // m2 is still in its intro; m1's question 0 is open.
  expectError(() => s.engine.answer(c.id, m2, 0, 0), "ROUND_CLOSED");
  expectError(() => s.engine.answer(a.id, m2, 0, 0), "NOT_IN_MATCH"); // cross-match
  expectError(() => s.engine.answer(c.id, m1, 0, 0), "NOT_IN_MATCH");
  expectError(() => s.engine.answer(outsider.id, m1, 0, 0), "NOT_IN_MATCH");
  expectError(() => s.engine.answer(a.id, m1, 1, 0), "WRONG_ROUND");
  expectError(() => s.engine.forfeit(c.id, m1), "NOT_IN_MATCH");

  s.engine.answer(a.id, m1, 0, 0);
  expectError(() => s.engine.answer(a.id, m1, 0, 1), "ALREADY_ANSWERED");
  // Rejected attempts announced nothing.
  assert.equal(eventsFor(s, b.id, "duel:answered").length, 1);

  // Late answer (past 20 s + 2 s grace) without the timer having fired yet is refused and closes the round.
  s.env.clock.now = new Date(s.env.clock.now.getTime() + 22_001);
  expectError(() => s.engine.answer(b.id, m1, 0, 0), "ROUND_CLOSED");
  const r = lastFor<RoundResultView>(s, a.id, "duel:round_result")!;
  assert.equal(r.answers.find((x) => x.userId === b.id)!.choice, null);
  // During the reveal no answers are taken.
  expectError(() => s.engine.answer(b.id, m1, 1, 0), "ROUND_CLOSED");
});

// ---------------------------------------------------------------- results + coins

test("full duel: winner +8 coins, duel persisted, learning events, history + stats", async () => {
  const s = setup();
  const a = await learner(s);
  const b = await learner(s);
  const matchId = await matchUp(s, a, b);
  const fin = playOut(s, matchId, a, b, (k) => k, wrong);

  assert.equal(fin.reason, "completed");
  assert.equal(fin.winnerId, a.id);
  assert.equal(fin.coinsAwarded, DUEL_WIN_COINS);
  assert.equal(fin.coinNote, null);
  assert.equal(fin.review.length, 5);
  const finB = lastFor<FinishedView>(s, b.id, "duel:finished")!;
  assert.equal(finB.coinsAwarded, 0);
  assert.equal(finB.winnerId, a.id);
  assert.equal(fin.players.find((p) => p.id === a.id)!.correctCount, 5);
  assert.equal(fin.players.find((p) => p.id === b.id)!.score, 0);

  const coins = s.env.ctx.db.prepare("SELECT coins FROM users WHERE id = ?").get(a.id) as { coins: number };
  assert.equal(coins.coins, DUEL_WIN_COINS);
  const txRows = s.env.ctx.db.prepare("SELECT amount, reason FROM coin_transactions WHERE user_id = ?").all(a.id);
  assert.deepEqual(txRows.map((r) => ({ ...r })), [{ amount: 8, reason: "duel_win" }]);
  assert.deepEqual(
    s.learning.map((e) => [e.userId, e.kind]),
    [
      [a.id, "duel_finished"],
      [a.id, "duel_won"],
      [b.id, "duel_finished"],
    ],
  );

  const meA = await request(s.env.app).get("/api/duels/me").set(auth(a.token)).expect(200);
  assert.deepEqual(
    { played: meA.body.stats.played, wins: meA.body.stats.wins, losses: meA.body.stats.losses, draws: meA.body.stats.draws },
    { played: 1, wins: 1, losses: 0, draws: 0 },
  );
  assert.equal(meA.body.stats.rewardedWinsToday, 1);
  assert.equal(meA.body.recent[0].outcome, "win");
  assert.equal(meA.body.recent[0].coins, 8);
  assert.equal(meA.body.recent[0].opponent.id, b.id);
  const meB = await request(s.env.app).get("/api/duels/me").set(auth(b.token)).expect(200);
  assert.equal(meB.body.stats.losses, 1);
  assert.equal(meB.body.recent[0].outcome, "lose");
  await request(s.env.app).get("/api/duels/me").expect(401);

  // The match is gone: both can queue again.
  assert.equal(s.engine.snapshot(a.id).match, null);
  assert.equal((await s.engine.queue(a.id, s.topicId)).status, "waiting");
});

test("draw: equal scores, no coins", async () => {
  const s = setup();
  const a = await learner(s);
  const b = await learner(s);
  const matchId = await matchUp(s, a, b);
  const fin = playOut(s, matchId, a, b, (k) => k, (k) => k);
  assert.equal(fin.winnerId, null);
  assert.equal(fin.coinsAwarded, 0);
  const me = await request(s.env.app).get("/api/duels/me").set(auth(a.token)).expect(200);
  assert.equal(me.body.stats.draws, 1);
  assert.equal(me.body.recent[0].outcome, "draw");
});

test("coin caps: 5 rewarded wins per day, same pair at most twice a day, reset next day", async () => {
  const s = setup();
  const champ = await learner(s);
  const rivals = [];
  for (let i = 0; i < 4; i++) rivals.push(await learner(s));

  const win = async (rival: { id: number }) => {
    const m = await matchUp(s, champ, rival);
    return playOut(s, m, champ, rival, (k) => k, wrong);
  };

  // Same pair: 2 rewarded, the 3rd is not.
  assert.equal((await win(rivals[0])).coinsAwarded, 8);
  assert.equal((await win(rivals[0])).coinsAwarded, 8);
  const third = await win(rivals[0]);
  assert.equal(third.coinsAwarded, 0);
  assert.equal(third.coinNote, "pair_cap");
  // Other rivals: 3 more rewarded -> 5 total, then the daily cap.
  assert.equal((await win(rivals[1])).coinsAwarded, 8);
  assert.equal((await win(rivals[1])).coinsAwarded, 8);
  assert.equal((await win(rivals[2])).coinsAwarded, 8);
  const capped = await win(rivals[3]);
  assert.equal(capped.coinsAwarded, 0);
  assert.equal(capped.coinNote, "daily_cap");
  const total = s.env.ctx.db.prepare("SELECT coins FROM users WHERE id = ?").get(champ.id) as { coins: number };
  assert.equal(total.coins, DUEL_DAILY_WIN_AWARDS * DUEL_WIN_COINS);

  // Next Tashkent day: rewards again.
  advance(s.env, 24 * 3600);
  assert.equal((await win(rivals[0])).coinsAwarded, 8);
  const me = await request(s.env.app).get("/api/duels/me").set(auth(champ.token)).expect(200);
  assert.equal(me.body.stats.wins, 8);
  assert.equal(me.body.stats.rewardedWinsToday, 1);
});

// ---------------------------------------------------------------- disconnects

test("disconnect: opponent wins after the grace period; forfeiter gets nothing", async () => {
  const s = setup();
  const a = await learner(s);
  const b = await learner(s);
  const matchId = await matchUp(s, a, b);

  s.engine.leave(a.id, `sock-${a.id}`);
  assert.deepEqual(lastFor(s, b.id, "duel:opponent_status"), {
    matchId,
    userId: a.id,
    connected: false,
    graceMs: DISCONNECT_GRACE_MS,
  });
  s.fake.tick(DISCONNECT_GRACE_MS - 1);
  assert.equal(eventsFor(s, b.id, "duel:finished").length, 0);
  s.fake.tick(1);
  const fin = lastFor<FinishedView>(s, b.id, "duel:finished")!;
  assert.equal(fin.reason, "forfeit");
  assert.equal(fin.winnerId, b.id);
  assert.equal(fin.forfeitUserId, a.id);
  // Forfeit in round 1: a win, but not a paid one (anti-farming).
  assert.equal(fin.coinsAwarded, 0);
  assert.equal(fin.coinNote, "forfeit_early");
  assert.deepEqual(fin.review, []); // nothing was revealed, nothing leaks
  assert.equal(s.learning.length, 0);
  const row = s.env.ctx.db.prepare("SELECT end_reason, winner_id, forfeit_user_id FROM duels").get() as Record<string, unknown>;
  assert.deepEqual({ ...row }, { end_reason: "forfeit", winner_id: b.id, forfeit_user_id: a.id });
});

test("disconnect: forfeit after 3 rounds pays the winner, never the leaver", async () => {
  const s = setup();
  const a = await learner(s);
  const b = await learner(s);
  const matchId = await matchUp(s, a, b);
  for (let i = 0; i < 3; i++) {
    const q = currentQuestion(s, a.id);
    const k = correctFor(s, q);
    s.engine.answer(a.id, matchId, q.round, k); // the leaver is ahead
    s.engine.answer(b.id, matchId, q.round, wrong(k));
    s.fake.tick(REVEAL_MS);
  }
  s.engine.leave(a.id, `sock-${a.id}`);
  s.fake.tick(DISCONNECT_GRACE_MS);
  const fin = lastFor<FinishedView>(s, b.id, "duel:finished")!;
  assert.equal(fin.winnerId, b.id);
  assert.equal(fin.coinsAwarded, DUEL_WIN_COINS);
  assert.equal(fin.review.length, 3);
  assert.equal(lastFor<FinishedView>(s, a.id, "duel:finished")!.coinsAwarded, 0);
  assert.deepEqual(
    s.learning.map((e) => [e.userId, e.kind]),
    [
      [b.id, "duel_finished"],
      [b.id, "duel_won"],
    ],
  );
});

test("disconnect: reconnecting within the grace resumes the match; explicit forfeit ends it", async () => {
  const s = setup();
  const a = await learner(s);
  const b = await learner(s);
  const matchId = await matchUp(s, a, b);
  const q = currentQuestion(s, a.id);

  s.engine.leave(a.id, `sock-${a.id}`);
  s.fake.tick(10_000);
  s.engine.join(a.id, "new-socket");
  assert.deepEqual(lastFor(s, b.id, "duel:opponent_status"), { matchId, userId: a.id, connected: true, graceMs: null });
  s.fake.tick(DISCONNECT_GRACE_MS);
  assert.equal(eventsFor(s, a.id, "duel:finished").length, 0);

  // Resume snapshot: the round 0 timer kept running on the server... and has closed by now.
  const snap = s.engine.snapshot(a.id).match!;
  assert.equal(snap.matchId, matchId);
  assert.equal(snap.rounds.length >= 1, true);
  assert.equal(snap.rounds[0].round, q.round);

  s.engine.forfeit(a.id, matchId);
  const fin = lastFor<FinishedView>(s, b.id, "duel:finished")!;
  assert.equal(fin.reason, "forfeit");
  assert.equal(fin.winnerId, b.id);
  assert.equal(s.engine.snapshot(a.id).match, null);
});

test("disconnect: both players gone -> abandoned, no winner, no coins", async () => {
  const s = setup();
  const a = await learner(s);
  const b = await learner(s);
  await matchUp(s, a, b);
  s.engine.leave(a.id, `sock-${a.id}`);
  s.engine.leave(b.id, `sock-${b.id}`);
  s.fake.tick(DISCONNECT_GRACE_MS);
  const fin = lastFor<FinishedView>(s, a.id, "duel:finished")!;
  assert.equal(fin.reason, "abandoned");
  assert.equal(fin.winnerId, null);
  assert.equal(fin.coinsAwarded, 0);
});

// ---------------------------------------------------------------- challenges

test("challenge: invite, decline, accept, expiry, gates", async () => {
  const s = setup();
  const a = await learner(s);
  const b = await learner(s);
  const notReady = await learner(s, s.topicIds[1]); // watched another topic only
  const outsider = await registerUser(s.env);

  await expectReject(s.engine.challenge(a.id, s.topicId, a.id), "BAD_REQUEST");
  await expectReject(s.engine.challenge(a.id, s.topicId, outsider.id), "FORBIDDEN");
  await expectReject(s.engine.challenge(a.id, s.topicId, notReady.id), "OPPONENT_NOT_READY");
  await expectReject(s.engine.challenge(a.id, s.topicId, 999_999), "NOT_FOUND");
  await expectReject(s.engine.challenge(outsider.id, s.topicId, a.id), "FORBIDDEN");

  // Decline.
  const sent1 = await s.engine.challenge(a.id, s.topicId, b.id);
  assert.equal(sent1.status, "sent");
  const id1 = (sent1 as { challengeId: string }).challengeId;
  const invite = lastFor<{ challengeId: string; from: { id: number }; topic: { id: number } }>(s, b.id, "duel:invite")!;
  assert.equal(invite.challengeId, id1);
  assert.equal(invite.from.id, a.id);
  assert.equal(invite.topic.id, s.topicId);
  assert.deepEqual(
    s.engine.snapshot(b.id).incoming.map((i) => i.challengeId),
    [id1],
  );
  // The bell gets a notification too.
  const note = s.env.ctx.db.prepare("SELECT kind, link FROM notifications WHERE user_id = ?").get(b.id) as Record<string, unknown>;
  assert.deepEqual({ ...note }, { kind: "duel_challenge", link: `/duel?topic=${s.topicId}` });
  await expectReject(s.engine.respond(a.id, id1, true), "CHALLENGE_NOT_FOUND"); // only the invitee answers
  assert.deepEqual(await s.engine.respond(b.id, id1, false), { status: "declined" });
  assert.deepEqual(lastFor(s, a.id, "duel:challenge_update"), { challengeId: id1, status: "declined" });
  await expectReject(s.engine.respond(b.id, id1, true), "CHALLENGE_NOT_FOUND");

  // Expiry.
  const id2 = ((await s.engine.challenge(a.id, s.topicId, b.id)) as { challengeId: string }).challengeId;
  s.fake.tick(CHALLENGE_TTL_MS);
  assert.deepEqual(lastFor(s, a.id, "duel:challenge_update"), { challengeId: id2, status: "expired" });
  assert.deepEqual(lastFor(s, b.id, "duel:challenge_update"), { challengeId: id2, status: "expired" });
  await expectReject(s.engine.respond(b.id, id2, true), "CHALLENGE_NOT_FOUND");
  assert.deepEqual(s.engine.snapshot(b.id).incoming, []);

  // Withdrawn by the challenger.
  const id3 = ((await s.engine.challenge(a.id, s.topicId, b.id)) as { challengeId: string }).challengeId;
  assert.deepEqual(s.engine.cancel(a.id), { left: false, withdrawn: true });
  assert.deepEqual(lastFor(s, b.id, "duel:challenge_update"), { challengeId: id3, status: "cancelled" });

  // Accept -> match.
  const id4 = ((await s.engine.challenge(a.id, s.topicId, b.id)) as { challengeId: string }).challengeId;
  const acc = await s.engine.respond(b.id, id4, true);
  assert.equal(acc.status, "accepted");
  const matchId = (acc as { matchId: string }).matchId;
  assert.deepEqual(lastFor(s, a.id, "duel:challenge_update"), { challengeId: id4, status: "accepted", matchId });
  assert.equal(lastFor<MatchView>(s, a.id, "duel:matched")!.mode, "challenge");
  assert.equal(lastFor<MatchView>(s, b.id, "duel:matched")!.matchId, matchId);

  // Busy players cannot be challenged.
  const c = await learner(s);
  await expectReject(s.engine.challenge(c.id, s.topicId, a.id), "OPPONENT_BUSY");

  // Opponents list: classmates with readiness / presence / busy flags.
  const list = await request(s.env.app).get(`/api/topics/${s.topicId}/duels/opponents`).set(auth(c.token)).expect(200);
  const byId = new Map(list.body.opponents.map((o: { id: number }) => [o.id, o]));
  assert.deepEqual(byId.get(a.id), {
    id: a.id,
    displayName: a.username,
    rank: { key: "bronze", name: "Bronza" },
    ready: true,
    online: true,
    busy: true,
  });
  assert.equal((byId.get(notReady.id) as { ready: boolean }).ready, false);
  assert.equal(byId.has(outsider.id), false);
});

// ---------------------------------------------------------------- Socket.IO end to end

async function startSocketServer(env: TestEnv) {
  const httpServer = createServer(env.app);
  const io = new Server(httpServer);
  const detach = attachCommunitySocket(io, env.ctx);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = httpServer.address() as AddressInfo;
  const clients: ClientSocket[] = [];
  return {
    url: `http://127.0.0.1:${port}`,
    clients,
    close: async () => {
      for (const c of clients) c.disconnect();
      detach();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      httpServer.closeAllConnections();
    },
  };
}

function connect(srv: { url: string; clients: ClientSocket[] }, token: string): Promise<ClientSocket> {
  const client = ioClient(srv.url, { auth: { token }, transports: ["websocket"], reconnection: false, forceNew: true });
  srv.clients.push(client);
  return new Promise((resolve, reject) => {
    client.once("connect", () => resolve(client));
    client.once("connect_error", reject);
  });
}

type AckResponse = { ok: boolean; error?: { code: string }; [k: string]: unknown };
const emitAck = (c: ClientSocket, event: string, payload?: unknown) =>
  c.timeout(2000).emitWithAck(event, payload) as Promise<AckResponse>;

function waitFor<T>(c: ClientSocket, event: string, ms = 2000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), ms);
    c.once(event, (p: T) => {
      clearTimeout(timer);
      resolve(p);
    });
  });
}

test("socket: queue -> match -> question (no answer key) -> answer ack -> round result; validation", async (t) => {
  const s = setup();
  const srv = await startSocketServer(s.env);
  t.after(() => srv.close());
  const a = await learner(s, s.topicId, false);
  const b = await learner(s, s.topicId, false);
  const outsider = await registerUser(s.env);
  const ca = await connect(srv, a.token);
  const cb = await connect(srv, b.token);
  const co = await connect(srv, outsider.token);

  // Validation + gates over the wire; the socket survives bad input.
  assert.equal((await emitAck(ca, "duel:queue", { topicId: "x" })).error?.code, "BAD_REQUEST");
  assert.equal((await emitAck(ca, "duel:answer", { matchId: "m", round: 0, choice: 9 })).error?.code, "BAD_REQUEST");
  assert.equal((await emitAck(co, "duel:queue", { topicId: s.topicId })).error?.code, "FORBIDDEN");
  const hello = await emitAck(ca, "duel:hello");
  assert.deepEqual(hello, { ok: true, queue: null, outgoing: null, incoming: [], match: null });

  assert.equal((await emitAck(ca, "duel:queue", { topicId: s.topicId })).status, "waiting");
  const matchedA = waitFor<MatchView>(ca, "duel:matched");
  const matchedB = waitFor<MatchView>(cb, "duel:matched");
  const res = await emitAck(cb, "duel:queue", { topicId: s.topicId });
  assert.equal(res.status, "matched");
  const [ma] = await Promise.all([matchedA, matchedB]);

  const qa = waitFor<QuestionView>(ca, "duel:question");
  const qb = waitFor<QuestionView>(cb, "duel:question");
  s.fake.tick(INTRO_MS);
  const [questionA, questionB] = await Promise.all([qa, qb]);
  assert.deepEqual(questionA, questionB);
  assertNoAnswerLeak(questionA);
  const key = correctFor(s, questionA);

  // The outsider cannot answer in this match.
  assert.equal(
    (await emitAck(co, "duel:answer", { matchId: ma.matchId, round: 0, choice: key })).error?.code,
    "NOT_IN_MATCH",
  );

  const seenByB = waitFor<{ userId: number }>(cb, "duel:answered");
  s.fake.tick(3000);
  const ackA = await emitAck(ca, "duel:answer", { matchId: ma.matchId, round: 0, choice: key });
  assert.deepEqual(ackA, { ok: true, accepted: true, round: 0 });
  assert.equal((await seenByB).userId, a.id);
  assert.equal((await emitAck(ca, "duel:answer", { matchId: ma.matchId, round: 0, choice: key })).error?.code, "ALREADY_ANSWERED");

  const resultA = waitFor<RoundResultView>(ca, "duel:round_result");
  await emitAck(cb, "duel:answer", { matchId: ma.matchId, round: 0, choice: wrong(key) });
  const r = await resultA;
  assert.equal(r.correctIndex, key);
  assert.equal(r.answers.find((x) => x.userId === a.id)!.points, roundPoints(true, 3000));

  // Leaving the duel screen: the opponent is told and wins after the grace period.
  const status = waitFor<{ connected: boolean }>(cb, "duel:opponent_status");
  ca.disconnect();
  assert.equal((await status).connected, false);
  const finished = waitFor<FinishedView>(cb, "duel:finished");
  s.fake.tick(REVEAL_MS + DISCONNECT_GRACE_MS);
  const fin = await finished;
  assert.equal(fin.winnerId, b.id);
  assert.equal(fin.reason, "forfeit");
});

test("socket: challenge invite reaches the invitee's room; accept starts the match for both", async (t) => {
  const s = setup();
  const srv = await startSocketServer(s.env);
  t.after(() => srv.close());
  const a = await learner(s, s.topicId, false);
  const b = await learner(s, s.topicId, false);
  const ca = await connect(srv, a.token);
  const cb = await connect(srv, b.token);

  const invite = waitFor<{ challengeId: string; from: { id: number } }>(cb, "duel:invite");
  const sent = await emitAck(ca, "duel:challenge", { topicId: s.topicId, userId: b.id });
  assert.equal(sent.status, "sent");
  const inv = await invite;
  assert.equal(inv.from.id, a.id);

  const update = waitFor<{ status: string; matchId: string }>(ca, "duel:challenge_update");
  const matched = waitFor<MatchView>(ca, "duel:matched");
  const acc = await emitAck(cb, "duel:respond", { challengeId: inv.challengeId, accept: true });
  assert.equal(acc.status, "accepted");
  assert.equal((await update).status, "accepted");
  assert.equal((await matched).matchId, acc.matchId);
});
