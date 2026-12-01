import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import type { GeneratedQuestion, QuizGenerator } from "../src/context.ts";
import { advance, auth, makeTestEnv, registerUser, type TestEnv } from "./helpers.ts";
import { createQuizService, getQuizService } from "../src/modules/quiz/service.ts";

/*
 * The quiz module is the battle's internal question pool. It has no HTTP routes, so these
 * tests drive the service directly; the first tests pin down that the legacy /quiz
 * endpoints (which completed topics and paid coins with no video watched and no battle,
 * and exposed the pool ahead of a battle) stay gone.
 */

const AI_QUESTIONS: GeneratedQuestion[] = [0, 1, 2, 3, 0].map((correctIndex, i) => ({
  question: `AI savol ${i + 1}`,
  options: ["A", "B", "C", "D"],
  correctIndex,
  explanation: `Izoh ${i + 1}`,
}));
const AI_ANSWERS = AI_QUESTIONS.map((q) => q.correctIndex);

function fakeGenerator(opts: { fail?: boolean; delayMs?: number; questions?: GeneratedQuestion[] } = {}) {
  const calls: Array<{ courseTitle: string; topicTitle: string; summary: string }> = [];
  const signals: Array<AbortSignal | undefined> = [];
  const generator: QuizGenerator = {
    async generate(input, options) {
      calls.push(input);
      signals.push(options?.signal);
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      if (opts.fail) throw new Error("model exploded");
      return structuredClone(opts.questions ?? AI_QUESTIONS);
    },
  };
  return { generator, calls, signals };
}

function firstPythonTopic(env: TestEnv) {
  return env.ctx.db
    .prepare(
      `SELECT t.id, t.course_id AS courseId, t.title, t.summary, t.fallback_quiz_json AS fallback
         FROM topics t JOIN courses c ON c.id = t.course_id
        WHERE c.slug = 'python-asoslari' ORDER BY t.position LIMIT 1`,
    )
    .get() as { id: number; courseId: number; title: string; summary: string; fallback: string };
}

async function enrolledUser(env: TestEnv) {
  const user = await registerUser(env);
  const topic = firstPythonTopic(env);
  await request(env.app).post(`/api/courses/${topic.courseId}/enroll`).set(auth(user.token)).expect(201);
  return { ...user, topic };
}

function coins(env: TestEnv, userId: number) {
  const u = env.ctx.db.prepare("SELECT coins FROM users WHERE id = ?").get(userId) as { coins: number };
  const n = env.ctx.db.prepare("SELECT COUNT(*) AS n FROM coin_transactions WHERE user_id = ?").get(userId) as {
    n: number;
  };
  return { coins: u.coins, transactions: n.n };
}

function assertNoAnswers(body: unknown) {
  const s = JSON.stringify(body);
  assert.equal(s.includes("correctIndex"), false, "correctIndex leaked");
  assert.equal(s.includes("explanation"), false, "explanation leaked");
  assert.equal(s.includes("Izoh"), false, "explanation text leaked");
}

function storedPool(env: TestEnv, topicId: number) {
  return env.ctx.db.prepare("SELECT questions_json, source FROM quizzes WHERE topic_id = ?").get(topicId) as
    | { questions_json: string; source: string }
    | undefined;
}

test("legacy quiz endpoints are not mounted: no pool preview, no completion, no coins", async () => {
  const { generator, calls } = fakeGenerator();
  const env = makeTestEnv({ quizGenerator: generator });
  const { token, id, topic } = await enrolledUser(env);

  // Unauthenticated and authenticated + enrolled alike: the paths simply do not exist.
  for (const headers of [{}, auth(token)]) {
    const get = await request(env.app).get(`/api/topics/${topic.id}/quiz`).set(headers);
    assert.equal(get.status, 404);
    assert.equal(get.body.error.code, "NOT_FOUND");
    const submit = await request(env.app)
      .post(`/api/topics/${topic.id}/quiz/submit`)
      .set(headers)
      .send({ answers: AI_ANSWERS });
    assert.equal(submit.status, 404);
    assert.equal(submit.body.error.code, "NOT_FOUND");
  }

  // Nothing was generated, shown, completed or paid.
  assert.equal(calls.length, 0, "the pool must not be built by a stray /quiz request");
  assert.equal(storedPool(env, topic.id), undefined);
  const progress = env.ctx.db
    .prepare("SELECT COUNT(*) AS n FROM topic_progress WHERE user_id = ?")
    .get(id) as { n: number };
  assert.equal(progress.n, 0);
  const attempts = env.ctx.db.prepare("SELECT COUNT(*) AS n FROM quiz_attempts").get() as { n: number };
  assert.equal(attempts.n, 0);
  assert.deepEqual(coins(env, id), { coins: 0, transactions: 0 });

  const card = await request(env.app).get(`/api/courses/${topic.courseId}`).set(auth(token)).expect(200);
  assert.equal(card.body.topics[0].completed, false);
});

test("quiz service has no submit path: only the battle can complete a topic", () => {
  const env = makeTestEnv();
  const svc = createQuizService(env.ctx);
  assert.deepEqual(Object.keys(svc), ["getQuiz"]);
  assert.equal(getQuizService(env.ctx), getQuizService(env.ctx), "one shared service per context");
});

test("pool access: 404 unknown topic, 403 not enrolled, model never called", async () => {
  const { generator, calls } = fakeGenerator();
  const env = makeTestEnv({ quizGenerator: generator });
  const svc = createQuizService(env.ctx);
  const topic = firstPythonTopic(env);
  const { id } = await registerUser(env);

  await assert.rejects(svc.getQuiz(id, 99999), { status: 404 });
  await assert.rejects(svc.getQuiz(id, topic.id), { status: 403, code: "FORBIDDEN" });
  assert.equal(calls.length, 0, "model must not be called for unauthorized users");
  assert.equal(storedPool(env, topic.id), undefined);
});

test("AI pool: generated from DB content only, cached across users, public shape has no answers", async () => {
  const { generator, calls } = fakeGenerator();
  const env = makeTestEnv({ quizGenerator: generator });
  const svc = createQuizService(env.ctx);
  const a = await enrolledUser(env);
  const { topic } = a;

  const quiz = await svc.getQuiz(a.id, topic.id);
  assert.equal(quiz.topicId, topic.id);
  assert.equal(quiz.source, "ai");
  assert.equal(quiz.questions.length, 5);
  assert.deepEqual(quiz.questions[0], { index: 0, question: "AI savol 1", options: ["A", "B", "C", "D"] });
  assertNoAnswers(quiz);

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { courseTitle: "Python asoslari", topicTitle: topic.title, summary: topic.summary });

  const b = await enrolledUser(env);
  assert.deepEqual(await svc.getQuiz(b.id, topic.id), quiz);
  assert.equal(calls.length, 1);

  // The stored pool (server-side only) keeps the answer key for the battle.
  const row = storedPool(env, topic.id)!;
  assert.equal(row.source, "ai");
  assert.deepEqual(
    (JSON.parse(row.questions_json) as GeneratedQuestion[]).map((q) => q.correctIndex),
    AI_ANSWERS,
  );
});

test("concurrent first requests trigger exactly one generation", async () => {
  const { generator, calls } = fakeGenerator({ delayMs: 30 });
  const env = makeTestEnv({ quizGenerator: generator });
  const svc = createQuizService(env.ctx);
  const a = await enrolledUser(env);
  const b = await enrolledUser(env);

  const results = await Promise.all([
    svc.getQuiz(a.id, a.topic.id),
    svc.getQuiz(b.id, a.topic.id),
    svc.getQuiz(a.id, a.topic.id),
  ]);
  for (const r of results) {
    assert.equal(r.source, "ai");
    assert.deepEqual(r, results[0]);
  }
  assert.equal(calls.length, 1);
  const n = env.ctx.db.prepare("SELECT COUNT(*) AS n FROM quizzes").get() as { n: number };
  assert.equal(n.n, 1);
});

test("generator failure falls back to static questions and caches them", async (t) => {
  const errorLog = t.mock.method(console, "error", () => {});
  const { generator, calls } = fakeGenerator({ fail: true });
  const env = makeTestEnv({ quizGenerator: generator });
  const svc = createQuizService(env.ctx);
  const { id, topic } = await enrolledUser(env);

  const quiz = await svc.getQuiz(id, topic.id);
  assert.equal(quiz.source, "fallback");
  const fallback = JSON.parse(topic.fallback) as GeneratedQuestion[];
  assert.deepEqual(
    quiz.questions.map((q) => q.question),
    fallback.map((q) => q.question),
  );
  assertNoAnswers(quiz);
  assert.equal(calls.length, 1);
  assert.ok(errorLog.mock.callCount() >= 1);

  await svc.getQuiz(id, topic.id);
  assert.equal(calls.length, 1, "fallback is cached, model not retried per request");
});

test("invalid generator output (too few valid questions) falls back", async (t) => {
  t.mock.method(console, "error", () => {});
  const bad = [
    { question: "ok?", options: ["a", "b", "c", "d"], correctIndex: 7, explanation: "x" },
    { question: "two options", options: ["a", "b"], correctIndex: 0, explanation: "x" },
  ] as GeneratedQuestion[];
  const { generator } = fakeGenerator({ questions: bad });
  const env = makeTestEnv({ quizGenerator: generator });
  const { id, topic } = await enrolledUser(env);
  const quiz = await createQuizService(env.ctx).getQuiz(id, topic.id);
  assert.equal(quiz.source, "fallback");
});

test("no generator configured uses the fallback pool", async () => {
  const env = makeTestEnv();
  const { id, topic } = await enrolledUser(env);
  const quiz = await createQuizService(env.ctx).getQuiz(id, topic.id);
  assert.equal(quiz.source, "fallback");
  assert.equal(quiz.questions.length, 3);
  assertNoAnswers(quiz);
  for (const q of quiz.questions) assert.equal(q.options.length, 4);
});

test("no generator and no fallback -> 503 QUIZ_UNAVAILABLE, nothing cached", async (t) => {
  t.mock.method(console, "error", () => {});
  const env = makeTestEnv();
  const { id, topic } = await enrolledUser(env);
  env.ctx.db.prepare("UPDATE topics SET fallback_quiz_json = NULL WHERE id = ?").run(topic.id);
  await assert.rejects(createQuizService(env.ctx).getQuiz(id, topic.id), { status: 503, code: "QUIZ_UNAVAILABLE" });
  const n = env.ctx.db.prepare("SELECT COUNT(*) AS n FROM quizzes").get() as { n: number };
  assert.equal(n.n, 0);
});

test("cached pool is reused even if the generator and fallback change later", async () => {
  const questions = structuredClone(AI_QUESTIONS);
  const { generator, calls } = fakeGenerator({ questions });
  const env = makeTestEnv({ quizGenerator: generator });
  const svc = createQuizService(env.ctx);
  const { id, topic } = await enrolledUser(env);
  await svc.getQuiz(id, topic.id);

  const shifted = AI_ANSWERS.map((a) => (a + 1) % 4);
  questions.forEach((q, i) => (q.correctIndex = shifted[i]!));
  env.ctx.db
    .prepare("UPDATE topics SET fallback_quiz_json = ? WHERE id = ?")
    .run(JSON.stringify(AI_QUESTIONS.map((q, i) => ({ ...q, correctIndex: shifted[i] }))), topic.id);

  await svc.getQuiz(id, topic.id);
  assert.equal(calls.length, 1, "the pool must not be regenerated");
  assert.deepEqual(
    (JSON.parse(storedPool(env, topic.id)!.questions_json) as GeneratedQuestion[]).map((q) => q.correctIndex),
    AI_ANSWERS,
  );
});

test("generation failure without fallback is remembered for 5 minutes per topic", async (t) => {
  t.mock.method(console, "error", () => {});
  const { generator, calls, signals } = fakeGenerator({ fail: true });
  const env = makeTestEnv({ quizGenerator: generator });
  const svc = createQuizService(env.ctx);
  const { id, topic } = await enrolledUser(env);
  env.ctx.db.prepare("UPDATE topics SET fallback_quiz_json = NULL WHERE id = ?").run(topic.id);

  for (let i = 0; i < 10; i++) {
    await assert.rejects(svc.getQuiz(id, topic.id), { status: 503, code: "QUIZ_UNAVAILABLE" });
  }
  assert.equal(calls.length, 1, "model must not be retried on every request");
  assert.ok(signals[0] instanceof AbortSignal, "generator receives an AbortSignal for cancellation");

  advance(env, 4 * 60 + 59);
  await assert.rejects(svc.getQuiz(id, topic.id), { status: 503 });
  assert.equal(calls.length, 1);

  advance(env, 1);
  await assert.rejects(svc.getQuiz(id, topic.id), { status: 503 });
  assert.equal(calls.length, 2, "retried after 5 minutes");
});

test("generator timeout aborts the signal passed to the generator", async (t) => {
  t.mock.method(console, "error", () => {});
  let seen: AbortSignal | undefined;
  const generator: QuizGenerator = {
    generate(_input, options) {
      seen = options?.signal;
      return new Promise(() => {}); // never settles
    },
  };
  const env = makeTestEnv({ quizGenerator: generator });
  const user = await registerUser(env);
  const topic = firstPythonTopic(env);
  env.ctx.db
    .prepare("INSERT INTO enrollments (user_id, course_id, enrolled_at) VALUES (?, ?, ?)")
    .run(user.id, topic.courseId, env.clock.now.toISOString());
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = createQuizService(env.ctx).getQuiz(user.id, topic.id);
  await Promise.resolve();
  t.mock.timers.tick(60_000);
  const quiz = await pending;
  assert.equal(quiz.source, "fallback");
  assert.equal(seen?.aborted, true);
});
