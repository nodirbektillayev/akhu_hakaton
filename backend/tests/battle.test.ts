import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import type { GeneratedQuestion, QuizGenerator } from "../src/context.ts";
import { seedAiAgentsCourse } from "../src/db/seed-ai-agents.ts";
import { awardCoins } from "../src/lib/coins.ts";
import { BOTS, roundPoints, seededRng, setBattleRng } from "../src/modules/battle/bot.ts";
import { advance, auth, makeTestEnv, registerUser, type TestEnv } from "./helpers.ts";
import { setAchievementsEnabled } from "../src/modules/achievements/service.ts";

interface Setup {
  env: TestEnv;
  courseId: number;
  topicId: number;
  topicIds: number[];
}

function setup(opts: { quizGenerator?: QuizGenerator; seed?: number } = {}): Setup {
  const env = makeTestEnv({ quizGenerator: opts.quizGenerator ?? null });
  setBattleRng(env.ctx, seededRng(opts.seed ?? 42));
  // These tests pin the battle's own coin rules; achievement rewards are covered in achievements.test.ts.
  setAchievementsEnabled(env.ctx, false);
  const courseId = seedAiAgentsCourse(env.ctx.db, env.clock.now);
  const topicIds = (
    env.ctx.db.prepare("SELECT id FROM topics WHERE course_id = ? ORDER BY position").all(courseId) as Array<{
      id: number;
    }>
  ).map((r) => r.id);
  return { env, courseId, topicIds, topicId: topicIds[0] };
}

/** Enrolled user that has opened topic 1 and watched its video (357 s -> 214.2 s needed). */
async function watchedUser(s: Setup, topicId = s.topicId) {
  const user = await registerUser(s.env);
  await request(s.env.app).post(`/api/courses/${s.courseId}/enroll`).set(auth(user.token)).expect(201);
  await request(s.env.app).get(`/api/courses/${s.courseId}/topics/${topicId}`).set(auth(user.token)).expect(200);
  const duration = (s.env.ctx.db.prepare("SELECT duration_sec FROM topics WHERE id = ?").get(topicId) as {
    duration_sec: number;
  }).duration_sec;
  advance(s.env, Math.ceil(duration * 0.6));
  await request(s.env.app).post(`/api/topics/${topicId}/watched`).set(auth(user.token)).expect(200);
  return user;
}

/** Server-side answer key of a battle (read straight from the DB, never from the API). */
function answerKey(env: TestEnv, battleId: number): number[] {
  const row = env.ctx.db.prepare("SELECT questions_json FROM battles WHERE id = ?").get(battleId) as {
    questions_json: string;
  };
  return (JSON.parse(row.questions_json) as Array<{ correctIndex: number }>).map((q) => q.correctIndex);
}

function coinTx(env: TestEnv, userId: number) {
  return (
    env.ctx.db.prepare("SELECT amount, reason FROM coin_transactions WHERE user_id = ? ORDER BY id").all(userId) as Array<{
      amount: number;
      reason: string;
    }>
  ).map((r) => ({ amount: r.amount, reason: r.reason }));
}

function assertNoAnswerLeak(body: unknown) {
  const s = JSON.stringify(body);
  assert.equal(s.includes("correctIndex"), false, "correctIndex leaked");
  assert.equal(s.includes("explanation"), false, "explanation leaked");
  assert.equal(s.includes("permutation"), false, "permutation leaked");
}

async function startBattle(s: Setup, token: string, difficulty = "medium", topicId = s.topicId) {
  const res = await request(s.env.app).post(`/api/topics/${topicId}/battles`).set(auth(token)).send({ difficulty });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.battle;
}

/** Answer every remaining question; `pick` chooses the answer from the key. */
async function playOut(
  s: Setup,
  token: string,
  battleId: number,
  pick: (correct: number) => number | null,
  thinkSeconds = 1,
) {
  const key = answerKey(s.env, battleId);
  let last;
  for (let i = 0; i < key.length; i++) {
    advance(s.env, thinkSeconds);
    last = await request(s.env.app)
      .post(`/api/battles/${battleId}/answer`)
      .set(auth(token))
      .send({ index: i, answer: pick(key[i]) });
    assert.equal(last.status, 200, JSON.stringify(last.body));
  }
  return last!.body;
}

test("battle endpoints require auth", async () => {
  const s = setup();
  await request(s.env.app).post(`/api/topics/${s.topicId}/watched`).expect(401);
  await request(s.env.app).post(`/api/topics/${s.topicId}/battles`).send({ difficulty: "easy" }).expect(401);
  await request(s.env.app).get("/api/battles/1").expect(401);
  await request(s.env.app).post("/api/battles/1/answer").send({ index: 0, answer: 0 }).expect(401);
});

test("video watched: enrollment, anti-cheat timing from first open, idempotent", async () => {
  const s = setup();
  const { env } = s;
  const { token } = await registerUser(env);

  await request(env.app).post("/api/topics/999999/watched").set(auth(token)).expect(404);
  await request(env.app).post(`/api/topics/${s.topicId}/watched`).set(auth(token)).expect(403);
  await request(env.app).post(`/api/courses/${s.courseId}/enroll`).set(auth(token)).expect(201);

  // Never opened: the whole 60% (ceil(0.6 * 357) = 215 s) remains.
  const never = await request(env.app).post(`/api/topics/${s.topicId}/watched`).set(auth(token));
  assert.equal(never.status, 409);
  assert.equal(never.body.error.code, "VIDEO_TOO_EARLY");
  assert.deepEqual(never.body.error.details, { secondsRemaining: 215 });

  // Battle is locked before the video is watched.
  const locked = await request(env.app)
    .post(`/api/topics/${s.topicId}/battles`)
    .set(auth(token))
    .send({ difficulty: "easy" });
  assert.equal(locked.status, 403);
  assert.equal(locked.body.error.code, "VIDEO_NOT_WATCHED");

  await request(env.app).get(`/api/courses/${s.courseId}/topics/${s.topicId}`).set(auth(token)).expect(200);
  advance(env, 100);
  const early = await request(env.app).post(`/api/topics/${s.topicId}/watched`).set(auth(token));
  assert.equal(early.status, 409);
  assert.equal(early.body.error.code, "VIDEO_TOO_EARLY");
  assert.equal(early.body.error.details.secondsRemaining, 115); // ceil(214.2 - 100)

  // Re-opening the topic does not reset (or advance) the timer.
  await request(env.app).get(`/api/courses/${s.courseId}/topics/${s.topicId}`).set(auth(token)).expect(200);
  advance(env, 114);
  const stillEarly = await request(env.app).post(`/api/topics/${s.topicId}/watched`).set(auth(token));
  assert.equal(stillEarly.status, 409);
  assert.equal(stillEarly.body.error.details.secondsRemaining, 1);

  advance(env, 1);
  const ok = await request(env.app).post(`/api/topics/${s.topicId}/watched`).set(auth(token)).expect(200);
  assert.deepEqual(ok.body, { videoWatched: true });
  const again = await request(env.app).post(`/api/topics/${s.topicId}/watched`).set(auth(token)).expect(200);
  assert.deepEqual(again.body, { videoWatched: true });

  const detail = await request(env.app).get(`/api/courses/${s.courseId}/topics/${s.topicId}`).set(auth(token));
  assert.equal(detail.body.videoWatched, true);
  assert.deepEqual(detail.body.battle, { unlocked: true, wins: 0, bestOutcome: null });

  // Watching is per topic.
  const other = await request(env.app).get(`/api/courses/${s.courseId}/topics/${s.topicIds[1]}`).set(auth(token));
  assert.equal(other.body.videoWatched, false);
  assert.equal(other.body.battle.unlocked, false);
});

test("battle: start state shape, options shuffled server-side, no answers in state", async () => {
  const s = setup();
  const user = await watchedUser(s);
  const battle = await startBattle(s, user.token, "medium");

  assert.deepEqual(Object.keys(battle).sort(), [
    "bot",
    "currentIndex",
    "difficulty",
    "id",
    "question",
    "result",
    "rounds",
    "score",
    "status",
    "timePerQuestionSec",
    "topicId",
    "totalQuestions",
  ]);
  assert.equal(battle.topicId, s.topicId);
  assert.equal(battle.status, "active");
  assert.equal(battle.difficulty, "medium");
  assert.deepEqual(battle.bot, { name: "Pro Bot", difficulty: "medium" });
  assert.equal(battle.totalQuestions, 5);
  assert.equal(battle.timePerQuestionSec, 20);
  assert.deepEqual(battle.score, { user: 0, bot: 0 });
  assert.equal(battle.currentIndex, 0);
  assert.deepEqual(battle.rounds, []);
  assert.equal(battle.result, null);
  assert.deepEqual(Object.keys(battle.question).sort(), ["botAnswersAtMs", "index", "options", "question"]);
  assert.equal(battle.question.index, 0);
  assert.equal(battle.question.options.length, 4);
  assert.ok(battle.question.botAnswersAtMs >= 5000 && battle.question.botAnswersAtMs <= 12000);
  assertNoAnswerLeak(battle);

  // The stored permutation maps back to the pool, and correctIndex follows the shuffle.
  const pool = JSON.parse(
    (s.env.ctx.db.prepare("SELECT questions_json FROM quizzes WHERE topic_id = ?").get(s.topicId) as {
      questions_json: string;
    }).questions_json,
  ) as GeneratedQuestion[];
  assert.equal(pool.length, 7);
  const stored = JSON.parse(
    (s.env.ctx.db.prepare("SELECT questions_json FROM battles WHERE id = ?").get(battle.id) as {
      questions_json: string;
    }).questions_json,
  ) as Array<GeneratedQuestion & { permutation: number[]; poolIndex: number }>;
  assert.equal(stored.length, 5);
  assert.equal(new Set(stored.map((q) => q.poolIndex)).size, 5);
  let reordered = 0;
  for (const q of stored) {
    const src = pool[q.poolIndex];
    assert.equal(q.question, src.question);
    assert.deepEqual(q.options, q.permutation.map((i) => src.options[i]));
    assert.equal(q.options[q.correctIndex], src.options[src.correctIndex]);
    if (q.permutation.some((p, i) => p !== i)) reordered++;
  }
  assert.ok(reordered > 0, "options should be shuffled");
  assert.equal(battle.question.question, stored[0].question);
  assert.deepEqual(battle.question.options, stored[0].options);

  // GET returns the same state; other users get 404.
  const got = await request(s.env.app).get(`/api/battles/${battle.id}`).set(auth(user.token)).expect(200);
  assert.deepEqual(got.body, { battle });
  const intruder = await registerUser(s.env);
  await request(s.env.app).get(`/api/battles/${battle.id}`).set(auth(intruder.token)).expect(404);
  await request(s.env.app)
    .post(`/api/battles/${battle.id}/answer`)
    .set(auth(intruder.token))
    .send({ index: 0, answer: 0 })
    .expect(404);
  await request(s.env.app).get("/api/battles/999999").set(auth(user.token)).expect(404);
});

test("battle: answer all 5 correctly -> win, pass, completion + win coins, review", async () => {
  const s = setup();
  const user = await watchedUser(s);
  const battle = await startBattle(s, user.token, "medium");
  const key = answerKey(s.env, battle.id);

  let state = battle;
  let userTotal = 0;
  let botTotal = 0;
  for (let i = 0; i < 5; i++) {
    advance(s.env, 1);
    const res = await request(s.env.app)
      .post(`/api/battles/${battle.id}/answer`)
      .set(auth(user.token))
      .send({ index: i, answer: key[i] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const { round } = res.body;
    assert.deepEqual(Object.keys(round).sort(), [
      "botCorrect",
      "botPoints",
      "botTimeMs",
      "index",
      "userAnswer",
      "userCorrect",
      "userPoints",
      "userTimeMs",
    ]);
    assert.equal(round.index, i);
    assert.equal(round.userAnswer, key[i]);
    assert.equal(round.userCorrect, true);
    assert.equal(round.userTimeMs, 1000);
    assert.equal(round.userPoints, 148); // 100 + round(50 * (1 - 1000/20000))
    // The bot's time was announced with the question; its points follow the same formula.
    assert.equal(round.botTimeMs, state.question.botAnswersAtMs);
    assert.equal(round.botPoints, roundPoints(round.botCorrect, round.botTimeMs));
    userTotal += round.userPoints;
    botTotal += round.botPoints;
    state = res.body.battle;
    assert.deepEqual(state.score, { user: userTotal, bot: botTotal });
    assert.equal(state.rounds.length, i + 1);
    if (i < 4) {
      assert.equal(state.status, "active");
      assert.equal(state.currentIndex, i + 1);
      assert.equal(state.question.index, i + 1);
      assert.equal(state.result, null);
      assertNoAnswerLeak(res.body);
    }
  }

  assert.equal(state.status, "finished");
  assert.equal(state.question, null);
  assert.equal(state.currentIndex, 5);
  const r = state.result;
  assert.equal(r.outcome, "win"); // 5 x 148 beats the bot's best possible 5 x 138
  assert.equal(r.correctCount, 5);
  assert.equal(r.total, 5);
  assert.equal(r.passed, true);
  assert.equal(r.coinsAwarded, 5 + BOTS.medium.winBonus);
  assert.equal(r.topicCompleted, true);
  assert.equal(r.courseProgressPercent, 7); // 1 of 14
  assert.equal(r.retryAfterSeconds, null);
  assert.equal(r.review.length, 5);
  r.review.forEach((item: { chosen: number; correctIndex: number; options: string[]; explanation: string }, i: number) => {
    assert.equal(item.chosen, key[i]);
    assert.equal(item.correctIndex, key[i]);
    assert.equal(item.options.length, 4);
    assert.ok(item.explanation.length > 0);
  });
  // Rounds never carry the answer key, even after finishing.
  assert.equal(JSON.stringify(state.rounds).includes("correctIndex"), false);

  assert.deepEqual(coinTx(s.env, user.id), [
    { amount: 5, reason: "quiz_pass" },
    { amount: 4, reason: "battle_win" },
  ]);
  const progress = s.env.ctx.db
    .prepare("SELECT best_score, completed_at FROM topic_progress WHERE user_id = ? AND topic_id = ?")
    .get(user.id, s.topicId) as { best_score: number; completed_at: string | null };
  assert.equal(progress.best_score, 100);
  assert.ok(progress.completed_at);

  const detail = await request(s.env.app).get(`/api/courses/${s.courseId}/topics/${s.topicId}`).set(auth(user.token));
  assert.equal(detail.body.completed, true);
  assert.deepEqual(detail.body.battle, { unlocked: true, wins: 1, bestOutcome: "win" });

  // Answering a finished battle is a conflict.
  const late = await request(s.env.app)
    .post(`/api/battles/${battle.id}/answer`)
    .set(auth(user.token))
    .send({ index: 5, answer: 0 });
  assert.equal(late.status, 409);
});

test("battle coins: completion once, win bonus once per difficulty", async () => {
  const s = setup();
  const user = await watchedUser(s);

  const b1 = await startBattle(s, user.token, "medium");
  const end1 = await playOut(s, user.token, b1.id, (c) => c);
  assert.equal(end1.battle.result.coinsAwarded, 9);

  const b2 = await startBattle(s, user.token, "medium");
  const end2 = await playOut(s, user.token, b2.id, (c) => c);
  assert.equal(end2.battle.result.outcome, "win");
  assert.equal(end2.battle.result.coinsAwarded, 0);
  assert.equal(end2.battle.result.topicCompleted, true);

  const b3 = await startBattle(s, user.token, "hard");
  assert.deepEqual(b3.bot, { name: "Master Bot", difficulty: "hard" });
  const end3 = await playOut(s, user.token, b3.id, (c) => c);
  assert.equal(end3.battle.result.outcome, "win");
  assert.equal(end3.battle.result.coinsAwarded, BOTS.hard.winBonus);

  const b4 = await startBattle(s, user.token, "easy");
  const end4 = await playOut(s, user.token, b4.id, (c) => c);
  assert.equal(end4.battle.result.coinsAwarded, BOTS.easy.winBonus);

  assert.deepEqual(coinTx(s.env, user.id), [
    { amount: 5, reason: "quiz_pass" },
    { amount: 4, reason: "battle_win" },
    { amount: 6, reason: "battle_win" },
    { amount: 2, reason: "battle_win" },
  ]);
  const coins = (s.env.ctx.db.prepare("SELECT coins FROM users WHERE id = ?").get(user.id) as { coins: number }).coins;
  assert.equal(coins, 17);

  const detail = await request(s.env.app).get(`/api/courses/${s.courseId}/topics/${s.topicId}`).set(auth(user.token));
  assert.deepEqual(detail.body.battle, { unlocked: true, wins: 4, bestOutcome: "win" });
});

test("battle after the topic was completed via the quiz: no second completion award", async () => {
  const s = setup();
  const user = await watchedUser(s);
  // The quiz has no HTTP route any more: seed a completion (and its coins) as an earlier
  // quiz pass would have stored it.
  s.env.ctx.db
    .prepare("INSERT INTO topic_progress (user_id, topic_id, best_score, completed_at) VALUES (?, ?, 100, ?)")
    .run(user.id, s.topicId, s.env.clock.now.toISOString());
  awardCoins(s.env.ctx.db, user.id, 5, "quiz_pass", s.env.clock.now);

  const b = await startBattle(s, user.token, "easy");
  const end = await playOut(s, user.token, b.id, (c) => c);
  assert.equal(end.battle.result.passed, true);
  assert.equal(end.battle.result.coinsAwarded, BOTS.easy.winBonus);
  assert.deepEqual(coinTx(s.env, user.id), [
    { amount: 5, reason: "quiz_pass" },
    { amount: 2, reason: "battle_win" },
  ]);
});

test("battle timing is measured by the server: late answers are timeouts", async () => {
  const s = setup();
  const user = await watchedUser(s);
  const battle = await startBattle(s, user.token, "easy");
  const key = answerKey(s.env, battle.id);

  // Within the 2 s grace: counts, scored as if answered at 20 s.
  advance(s.env, 21);
  const graced = await request(s.env.app)
    .post(`/api/battles/${battle.id}/answer`)
    .set(auth(user.token))
    .send({ index: 0, answer: key[0] });
  assert.equal(graced.status, 200);
  assert.equal(graced.body.round.userCorrect, true);
  assert.equal(graced.body.round.userTimeMs, 20000);
  assert.equal(graced.body.round.userPoints, 100);

  // Past deadline + grace: the correct answer is ignored.
  advance(s.env, 23);
  const late = await request(s.env.app)
    .post(`/api/battles/${battle.id}/answer`)
    .set(auth(user.token))
    .send({ index: 1, answer: key[1] });
  assert.equal(late.status, 200);
  assert.equal(late.body.round.userCorrect, false);
  assert.equal(late.body.round.userAnswer, null);
  assert.equal(late.body.round.userPoints, 0);
  assert.equal(late.body.round.userTimeMs, 20000);

  // Explicit timeout (null).
  advance(s.env, 3);
  const timeout = await request(s.env.app)
    .post(`/api/battles/${battle.id}/answer`)
    .set(auth(user.token))
    .send({ index: 2, answer: null });
  assert.equal(timeout.status, 200);
  assert.equal(timeout.body.round.userCorrect, false);
  assert.equal(timeout.body.round.userAnswer, null);
  assert.equal(timeout.body.round.userTimeMs, 3000);
  assert.equal(timeout.body.round.userPoints, 0);

  // Each question's clock starts when it is issued: a fast answer now scores high.
  advance(s.env, 2);
  const fast = await request(s.env.app)
    .post(`/api/battles/${battle.id}/answer`)
    .set(auth(user.token))
    .send({ index: 3, answer: key[3] });
  assert.equal(fast.body.round.userTimeMs, 2000);
  assert.equal(fast.body.round.userPoints, 145);
});

test("battle: wrong index / bad body -> 409 / 400", async () => {
  const s = setup();
  const user = await watchedUser(s);
  const battle = await startBattle(s, user.token, "easy");
  const send = (body: unknown) =>
    request(s.env.app).post(`/api/battles/${battle.id}/answer`).set(auth(user.token)).send(body as object);

  const wrong = await send({ index: 1, answer: 0 });
  assert.equal(wrong.status, 409);
  assert.equal(wrong.body.error.code, "WRONG_QUESTION_INDEX");
  await send({ index: 0, answer: 4 }).expect(400);
  await send({ index: 0 }).expect(400);
  await send({ index: -1, answer: 0 }).expect(400);
  await send({ index: 0, answer: "0" }).expect(400);
  await send({ index: 0, answer: 0 }).expect(200);
  const replay = await send({ index: 0, answer: 0 });
  assert.equal(replay.status, 409);

  await request(s.env.app)
    .post(`/api/topics/${s.topicId}/battles`)
    .set(auth(user.token))
    .send({ difficulty: "impossible" })
    .expect(400);
  await request(s.env.app).post(`/api/topics/${s.topicId}/battles`).set(auth(user.token)).send({}).expect(400);
  await request(s.env.app).post("/api/topics/999999/battles").set(auth(user.token)).send({ difficulty: "easy" }).expect(404);
});

test("failed battle: no review, no answers leaked, 60 s cooldown, no coins", async () => {
  const s = setup();
  const user = await watchedUser(s);
  await watchedUserTopic(s, user.token, s.topicIds[1]);
  const battle = await startBattle(s, user.token, "hard");
  const end = await playOut(s, user.token, battle.id, (c) => (c + 1) % 4);

  const r = end.battle.result;
  assert.equal(end.battle.status, "finished");
  assert.equal(r.correctCount, 0);
  assert.equal(r.passed, false);
  assert.equal(r.review, null);
  assert.equal(r.topicCompleted, false);
  assert.equal(r.coinsAwarded, 0);
  assert.equal(r.retryAfterSeconds, 60);
  assert.notEqual(r.outcome, "win");
  assertNoAnswerLeak(end);
  const got = await request(s.env.app).get(`/api/battles/${battle.id}`).set(auth(user.token)).expect(200);
  assertNoAnswerLeak(got.body);
  assert.deepEqual(coinTx(s.env, user.id), []);

  const blocked = await request(s.env.app)
    .post(`/api/topics/${s.topicId}/battles`)
    .set(auth(user.token))
    .send({ difficulty: "easy" });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error.code, "BATTLE_COOLDOWN");
  assert.deepEqual(blocked.body.error.details, { retryAfterSeconds: 60 });

  advance(s.env, 45);
  const later = await request(s.env.app)
    .post(`/api/topics/${s.topicId}/battles`)
    .set(auth(user.token))
    .send({ difficulty: "easy" });
  assert.equal(later.status, 429);
  assert.equal(later.body.error.details.retryAfterSeconds, 15);
  const state = await request(s.env.app).get(`/api/battles/${battle.id}`).set(auth(user.token));
  assert.equal(state.body.battle.result.retryAfterSeconds, 15);

  // The cooldown is per topic.
  await startBattle(s, user.token, "easy", s.topicIds[1]);

  advance(s.env, 15);
  await startBattle(s, user.token, "easy");
  const after = await request(s.env.app).get(`/api/battles/${battle.id}`).set(auth(user.token));
  assert.equal(after.body.battle.result.retryAfterSeconds, null);

  const detail = await request(s.env.app).get(`/api/courses/${s.courseId}/topics/${s.topicId}`).set(auth(user.token));
  assert.equal(detail.body.completed, false);
  assert.equal(detail.body.battle.wins, 0);
  assert.ok(["lose", "draw"].includes(detail.body.battle.bestOutcome));
});

async function watchedUserTopic(s: Setup, token: string, topicId: number) {
  await request(s.env.app).get(`/api/courses/${s.courseId}/topics/${topicId}`).set(auth(token)).expect(200);
  const d = (s.env.ctx.db.prepare("SELECT duration_sec FROM topics WHERE id = ?").get(topicId) as { duration_sec: number })
    .duration_sec;
  advance(s.env, Math.ceil(d * 0.6));
  await request(s.env.app).post(`/api/topics/${topicId}/watched`).set(auth(token)).expect(200);
}

test("starting a new battle abandons the active one; abandoning mid-battle starts the cooldown", async () => {
  const s = setup();
  const user = await watchedUser(s);
  const a = await startBattle(s, user.token, "easy");
  const b = await startBattle(s, user.token, "hard"); // nothing answered in A: no cooldown

  const aState = await request(s.env.app).get(`/api/battles/${a.id}`).set(auth(user.token)).expect(200);
  assert.equal(aState.body.battle.status, "abandoned");
  assert.equal(aState.body.battle.question, null);
  assert.equal(aState.body.battle.result, null);
  const answerA = await request(s.env.app)
    .post(`/api/battles/${a.id}/answer`)
    .set(auth(user.token))
    .send({ index: 0, answer: 0 });
  assert.equal(answerA.status, 409);

  // Answer one question of B, then try to restart: refused with the full cooldown, and B
  // is left untouched (still active, so it can still be finished).
  advance(s.env, 1);
  await request(s.env.app).post(`/api/battles/${b.id}/answer`).set(auth(user.token)).send({ index: 0, answer: 0 }).expect(200);
  const blocked = await request(s.env.app)
    .post(`/api/topics/${s.topicId}/battles`)
    .set(auth(user.token))
    .send({ difficulty: "medium" });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error.code, "BATTLE_COOLDOWN");
  assert.deepEqual(blocked.body.error.details, { retryAfterSeconds: 60 });
  let bState = await request(s.env.app).get(`/api/battles/${b.id}`).set(auth(user.token));
  assert.equal(bState.body.battle.status, "active");
  assert.equal(bState.body.battle.currentIndex, 1);

  // The wait counts from the last answer, as if B had been failed at that moment.
  advance(s.env, 45);
  const later = await request(s.env.app)
    .post(`/api/topics/${s.topicId}/battles`)
    .set(auth(user.token))
    .send({ difficulty: "medium" });
  assert.equal(later.status, 429);
  assert.equal(later.body.error.details.retryAfterSeconds, 15);

  // Once it has passed, the restart abandons B and does not start another cooldown.
  advance(s.env, 15);
  const c = await startBattle(s, user.token, "medium");
  bState = await request(s.env.app).get(`/api/battles/${b.id}`).set(auth(user.token));
  assert.equal(bState.body.battle.status, "abandoned");
  assert.equal(bState.body.battle.rounds.length, 1);
  const d = await startBattle(s, user.token, "easy"); // nothing answered in C
  const cState = await request(s.env.app).get(`/api/battles/${c.id}`).set(auth(user.token));
  assert.equal(cState.body.battle.status, "abandoned");

  // Only one active battle per (user, topic).
  const active = s.env.ctx.db
    .prepare("SELECT id FROM battles WHERE user_id = ? AND topic_id = ? AND status = 'active'")
    .all(user.id, s.topicId) as Array<{ id: number }>;
  assert.deepEqual(
    active.map((r) => r.id),
    [d.id],
  );
});

test("abandoning a battle at its last question is not a way around the fail cooldown", async () => {
  const s = setup();
  const user = await watchedUser(s);
  const b = await startBattle(s, user.token, "easy");
  const key = answerKey(s.env, b.id);
  for (let i = 0; i < 4; i++) {
    advance(s.env, 2);
    await request(s.env.app)
      .post(`/api/battles/${b.id}/answer`)
      .set(auth(user.token))
      .send({ index: i, answer: (key[i] + 1) % 4 })
      .expect(200);
  }
  // Same wait as failing the battle right now.
  const blocked = await request(s.env.app)
    .post(`/api/topics/${s.topicId}/battles`)
    .set(auth(user.token))
    .send({ difficulty: "easy" });
  assert.equal(blocked.status, 429);
  assert.deepEqual(blocked.body.error.details, { retryAfterSeconds: 60 });

  // The battle can still be finished; failing it starts the normal cooldown from then.
  advance(s.env, 10);
  const end = await request(s.env.app)
    .post(`/api/battles/${b.id}/answer`)
    .set(auth(user.token))
    .send({ index: 4, answer: (key[4] + 1) % 4 })
    .expect(200);
  assert.equal(end.body.battle.result.passed, false);
  assert.equal(end.body.battle.result.retryAfterSeconds, 60);
  const again = await request(s.env.app)
    .post(`/api/topics/${s.topicId}/battles`)
    .set(auth(user.token))
    .send({ difficulty: "easy" });
  assert.equal(again.status, 429);
  assert.deepEqual(again.body.error.details, { retryAfterSeconds: 60 });
  advance(s.env, 60);
  await startBattle(s, user.token, "easy");
});

test("a battle left mid-way long ago does not block a new one", async () => {
  const s = setup();
  const user = await watchedUser(s);
  const b = await startBattle(s, user.token, "medium");
  advance(s.env, 3);
  await request(s.env.app).post(`/api/battles/${b.id}/answer`).set(auth(user.token)).send({ index: 0, answer: 1 }).expect(200);
  advance(s.env, 60 * 60);
  const c = await startBattle(s, user.token, "medium");
  assert.equal(c.status, "active");
  const bState = await request(s.env.app).get(`/api/battles/${b.id}`).set(auth(user.token));
  assert.equal(bState.body.battle.status, "abandoned");
  // B was abandoned more than a cooldown after its last answer: no further wait.
  await startBattle(s, user.token, "hard");
});

test("a cached pool with fewer than 5 questions is topped up from the fallback questions", async () => {
  const s = setup();
  const user = await watchedUser(s);
  const fallback = JSON.parse(
    (s.env.ctx.db.prepare("SELECT fallback_quiz_json FROM topics WHERE id = ?").get(s.topicId) as {
      fallback_quiz_json: string;
    }).fallback_quiz_json,
  ) as GeneratedQuestion[];
  // A short AI pool (malformed questions were dropped) that repeats one fallback question.
  const short: GeneratedQuestion[] = [
    { question: "Generated question 1?", options: ["A", "B", "C", "D"], correctIndex: 0, explanation: "1" },
    { question: "Generated question 2?", options: ["A", "B", "C", "D"], correctIndex: 1, explanation: "2" },
    { ...fallback[0] },
  ];
  s.env.ctx.db
    .prepare("INSERT INTO quizzes (topic_id, questions_json, source, created_at) VALUES (?, ?, 'ai', ?)")
    .run(s.topicId, JSON.stringify(short), s.env.clock.now.toISOString());

  for (let round = 0; round < 5; round++) {
    const b = await startBattle(s, user.token, "easy");
    assert.equal(b.totalQuestions, 5);
    const stored = JSON.parse(
      (s.env.ctx.db.prepare("SELECT questions_json FROM battles WHERE id = ?").get(b.id) as {
        questions_json: string;
      }).questions_json,
    ) as GeneratedQuestion[];
    const texts = stored.map((q) => q.question);
    assert.equal(new Set(texts).size, 5, "no duplicate questions");
    for (const t of short.map((q) => q.question)) assert.ok(texts.includes(t), t);
    for (const q of stored) {
      const src = [...short, ...fallback].find((x) => x.question === q.question);
      assert.ok(src, q.question);
      assert.equal(q.options[q.correctIndex], src.options[src.correctIndex]);
    }
  }
  // The cached pool itself is not rewritten.
  const cached = s.env.ctx.db.prepare("SELECT questions_json FROM quizzes WHERE topic_id = ?").get(s.topicId) as {
    questions_json: string;
  };
  assert.equal((JSON.parse(cached.questions_json) as unknown[]).length, 3);

  // A full battle on the topped-up pool has 5 questions (3/5 pass mark, not 2/3).
  const b = await startBattle(s, user.token, "easy");
  const end = await playOut(s, user.token, b.id, (c) => c);
  assert.equal(end.battle.result.total, 5);
  assert.equal(end.battle.result.correctCount, 5);
});

test("bot plan follows the difficulty profile", async () => {
  const s = setup({ seed: 7 });
  const user = await watchedUser(s);
  for (const difficulty of ["easy", "medium", "hard"] as const) {
    const b = await startBattle(s, user.token, difficulty);
    assert.equal(b.bot.name, BOTS[difficulty].name);
    const stored = JSON.parse(
      (s.env.ctx.db.prepare("SELECT questions_json FROM battles WHERE id = ?").get(b.id) as { questions_json: string })
        .questions_json,
    ) as Array<{ bot?: { correct: boolean; timeMs: number } }>;
    // Only the issued question has a plan yet.
    assert.ok(stored[0].bot);
    assert.equal(stored[1].bot, undefined);
    const t = b.question.botAnswersAtMs;
    assert.ok(t >= BOTS[difficulty].minMs && t <= BOTS[difficulty].maxMs, `${difficulty}: ${t}`);
  }
  assert.equal(roundPoints(true, 0), 150);
  assert.equal(roundPoints(true, 20000), 100);
  assert.equal(roundPoints(true, 30000), 100);
  assert.equal(roundPoints(false, 1000), 0);
});

test("battle questions come from the AI-generated pool when a generator is configured", async () => {
  const aiQuestions: GeneratedQuestion[] = Array.from({ length: 8 }, (_, i) => ({
    question: `Generated question ${i + 1}?`,
    options: ["A", "B", "C", "D"],
    correctIndex: i % 4,
    explanation: `Because ${i + 1}`,
  }));
  let calls = 0;
  const s = setup({
    quizGenerator: {
      async generate() {
        calls++;
        return structuredClone(aiQuestions);
      },
    },
  });
  const user = await watchedUser(s);
  const b = await startBattle(s, user.token, "easy");
  assert.match(b.question.question, /^Generated question \d\?$/);
  assert.equal(calls, 1);
  const end = await playOut(s, user.token, b.id, (c) => c);
  assert.equal(end.battle.result.correctCount, 5);
  // The cached pool is reused.
  await startBattle(s, user.token, "easy");
  assert.equal(calls, 1);
});

test("battle requires enrollment", async () => {
  const s = setup();
  const user = await watchedUser(s);
  await request(s.env.app).delete(`/api/courses/${s.courseId}/enroll`).set(auth(user.token)).expect(204);
  await request(s.env.app)
    .post(`/api/topics/${s.topicId}/battles`)
    .set(auth(user.token))
    .send({ difficulty: "easy" })
    .expect(403);
});

test("watched gate: a topic without a duration still needs 3 minutes of watching", async () => {
  const s = setup();
  s.env.ctx.db.prepare("UPDATE topics SET duration_sec = 0 WHERE id = ?").run(s.topicId);
  const user = await registerUser(s.env);
  await request(s.env.app).post(`/api/courses/${s.courseId}/enroll`).set(auth(user.token)).expect(201);
  await request(s.env.app).get(`/api/courses/${s.courseId}/topics/${s.topicId}`).set(auth(user.token)).expect(200);
  const early = await request(s.env.app).post(`/api/topics/${s.topicId}/watched`).set(auth(user.token));
  assert.notEqual(early.status, 200);
  advance(s.env, 179);
  assert.notEqual((await request(s.env.app).post(`/api/topics/${s.topicId}/watched`).set(auth(user.token))).status, 200);
  advance(s.env, 1);
  await request(s.env.app).post(`/api/topics/${s.topicId}/watched`).set(auth(user.token)).expect(200);
});
