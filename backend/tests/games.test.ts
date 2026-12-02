import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import type { LearningEvent } from "../src/context.ts";
import { seedAiAgentsCourse } from "../src/db/seed-ai-agents.ts";
import { seededRng } from "../src/modules/battle/bot.ts";
import { setAchievementsEnabled } from "../src/modules/achievements/service.ts";
import { DAILY_COIN_CAP, setGamesRng, weekRange } from "../src/modules/games/common.ts";
import { GLOSSARIES } from "../src/modules/games/glossary.ts";
import { memoryScore } from "../src/modules/games/memory.ts";
import { speedMultiplier } from "../src/modules/games/speed.ts";
import { advance, auth, makeTestEnv, registerUser, type TestEnv } from "./helpers.ts";

interface Setup {
  env: TestEnv;
  courseId: number;
  topicIds: number[];
}

function setup(): Setup {
  const env = makeTestEnv();
  setGamesRng(env.ctx, seededRng(7));
  // These tests pin the mini game coin rules; achievement rewards are covered elsewhere.
  setAchievementsEnabled(env.ctx, false);
  const courseId = seedAiAgentsCourse(env.ctx.db, env.clock.now);
  const topicIds = (
    env.ctx.db.prepare("SELECT id FROM topics WHERE course_id = ? ORDER BY position").all(courseId) as Array<{
      id: number;
    }>
  ).map((r) => r.id);
  return { env, courseId, topicIds };
}

type User = Awaited<ReturnType<typeof registerUser>>;

/** Enrolled user who has opened the given topics (topic positions, 0-based). */
async function learner(s: Setup, open: number[] = [0, 1]): Promise<User> {
  const user = await registerUser(s.env);
  await request(s.env.app).post(`/api/courses/${s.courseId}/enroll`).set(auth(user.token)).expect(201);
  for (const i of open) {
    await request(s.env.app).get(`/api/courses/${s.courseId}/topics/${s.topicIds[i]}`).set(auth(user.token)).expect(200);
  }
  return user;
}

/** Mark a topic's video watched directly (the watch flow itself is covered by battle.test.ts). */
function markWatchedOnly(s: Setup, userId: number, topicIndex: number) {
  s.env.ctx.db
    .prepare(
      `INSERT INTO topic_views (user_id, topic_id, first_opened_at, video_watched_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (user_id, topic_id) DO UPDATE SET video_watched_at = excluded.video_watched_at`,
    )
    .run(userId, s.topicIds[topicIndex], s.env.clock.now.toISOString(), s.env.clock.now.toISOString());
}

/** Video watched and battle passed: the speed round only uses passed topics. */
function markWatched(s: Setup, userId: number, topicIndex: number) {
  markWatchedOnly(s, userId, topicIndex);
  s.env.ctx.db
    .prepare(
      `INSERT INTO topic_progress (user_id, topic_id, best_score, completed_at) VALUES (?, ?, 100, ?)
       ON CONFLICT (user_id, topic_id) DO UPDATE SET completed_at = excluded.completed_at`,
    )
    .run(userId, s.topicIds[topicIndex], s.env.clock.now.toISOString());
}

function coins(env: TestEnv, userId: number) {
  const rows = env.ctx.db
    .prepare("SELECT amount FROM coin_transactions WHERE user_id = ? AND reason = 'mini_game'")
    .all(userId) as Array<{ amount: number }>;
  return rows.reduce((sum, r) => sum + r.amount, 0);
}

/** card id -> pair number, read from the DB (never available over the API). */
function memoryKey(env: TestEnv, sessionId: number) {
  const row = env.ctx.db.prepare("SELECT state_json FROM game_sessions WHERE id = ?").get(sessionId) as {
    state_json: string;
  };
  const cards = (JSON.parse(row.state_json) as { cards: Array<{ id: string; kind: string; pair: number }> }).cards;
  const pairs = new Map<number, { term: string; definition: string }>();
  for (const c of cards) {
    const entry = pairs.get(c.pair) ?? { term: "", definition: "" };
    if (c.kind === "term") entry.term = c.id;
    else entry.definition = c.id;
    pairs.set(c.pair, entry);
  }
  return [...pairs.values()];
}

function speedKey(env: TestEnv, sessionId: number): number[] {
  const row = env.ctx.db.prepare("SELECT state_json FROM game_sessions WHERE id = ?").get(sessionId) as {
    state_json: string;
  };
  return (JSON.parse(row.state_json) as { questions: Array<{ correctIndex: number }> }).questions.map(
    (q) => q.correctIndex,
  );
}

async function startMemory(s: Setup, token: string) {
  const res = await request(s.env.app).post("/api/games/memory/start").set(auth(token)).send({ courseId: s.courseId });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.session;
}

const flip = (s: Setup, token: string, id: number, a: string, b: string) =>
  request(s.env.app).post(`/api/games/memory/${id}/flip-pair`).set(auth(token)).send({ a, b });

/** Play a whole memory board: `mistakes` wrong flips first, then every pair, `seconds` total. */
async function playMemory(s: Setup, token: string, opts: { mistakes?: number; seconds?: number } = {}) {
  const session = await startMemory(s, token);
  const key = memoryKey(s.env, session.id);
  for (let i = 0; i < (opts.mistakes ?? 0); i++) {
    const wrong = await flip(s, token, session.id, key[0].term, key[1].definition);
    assert.equal(wrong.body.match, false);
  }
  advance(s.env, opts.seconds ?? 10);
  let last;
  for (const p of key) {
    last = await flip(s, token, session.id, p.term, p.definition);
    assert.equal(last.status, 200, JSON.stringify(last.body));
    assert.equal(last.body.match, true);
  }
  return last!.body;
}

async function startSpeed(s: Setup, token: string) {
  const res = await request(s.env.app).post("/api/games/speed/start").set(auth(token)).send({ courseId: s.courseId });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.session;
}

const answer = (s: Setup, token: string, id: number, index: number, choice: number) =>
  request(s.env.app).post(`/api/games/speed/${id}/answer`).set(auth(token)).send({ index, answer: choice });

function assertNoAnswerLeak(body: unknown) {
  const text = JSON.stringify(body);
  for (const key of ["correctIndex", "explanation", "permutation", '"pair"', "state_json"]) {
    assert.equal(text.includes(key), false, `${key} leaked`);
  }
}

// ---------------------------------------------------------------------------- general

test("glossary: 14 topics, >= 4 pairs each, unique terms and definitions", () => {
  const course = GLOSSARIES["ai-agents-for-beginners"];
  const topics = Object.values(course);
  assert.equal(topics.length, 14);
  for (const pairs of topics) assert.ok(pairs.length >= 4);
  const all = topics.flat();
  assert.equal(new Set(all.map((p) => p.term.toLowerCase())).size, all.length, "duplicate term");
  assert.equal(new Set(all.map((p) => p.definition.toLowerCase())).size, all.length, "duplicate definition");
});

test("scoring helpers", () => {
  assert.equal(memoryScore(6, 0, 15_000), 1000);
  assert.equal(memoryScore(6, 2, 50_000), 1000 - 80 - 90);
  assert.equal(memoryScore(6, 100, 600_000), 50);
  assert.equal(memoryScore(4, 0, 0), 667);
  assert.deepEqual([1, 2, 3, 5, 6, 9].map(speedMultiplier), [1, 1, 2, 2, 3, 3]);
  assert.deepEqual(weekRange("2026-03-10"), { start: "2026-03-09", end: "2026-03-15" }); // Tuesday
  assert.deepEqual(weekRange("2026-03-15"), { start: "2026-03-09", end: "2026-03-15" }); // Sunday
  assert.deepEqual(weekRange("2026-03-16"), { start: "2026-03-16", end: "2026-03-22" }); // Monday
});

test("games endpoints require auth", async () => {
  const s = setup();
  const app = s.env.app;
  await request(app).get("/api/games/summary").expect(401);
  await request(app).get("/api/games/leaderboard?game=memory").expect(401);
  await request(app).post("/api/games/memory/start").send({ courseId: 1 }).expect(401);
  await request(app).get("/api/games/memory/1").expect(401);
  await request(app).post("/api/games/memory/1/flip-pair").send({ a: "x", b: "y" }).expect(401);
  await request(app).post("/api/games/speed/start").send({ courseId: 1 }).expect(401);
  await request(app).post("/api/games/speed/1/answer").send({ index: 0, answer: 0 }).expect(401);
  await request(app).post("/api/games/speed/1/finish").expect(401);
});

// ---------------------------------------------------------------------------- memory

test("memory start: course access, glossary and opened-topic requirements", async () => {
  const s = setup();
  const { env } = s;
  const user = await registerUser(env);
  const start = (courseId: number) =>
    request(env.app).post("/api/games/memory/start").set(auth(user.token)).send({ courseId });

  assert.equal((await start(999999)).status, 404);
  assert.equal((await start(s.courseId)).status, 403);
  await request(env.app).post(`/api/courses/${s.courseId}/enroll`).set(auth(user.token)).expect(201);
  const none = await start(s.courseId);
  assert.equal(none.status, 409);
  assert.equal(none.body.error.code, "NOT_ENOUGH_TOPICS");
  assert.equal(none.body.error.details.available, 0);

  // A course without a glossary (the seeded Uzbek demo course).
  const python = env.ctx.db.prepare("SELECT id FROM courses WHERE slug = 'python-asoslari'").get() as { id: number };
  await request(env.app).post(`/api/courses/${python.id}/enroll`).set(auth(user.token)).expect(201);
  const noGlossary = await start(python.id);
  assert.equal(noGlossary.status, 409);
  assert.equal(noGlossary.body.error.code, "GLOSSARY_UNAVAILABLE");

  // One opened topic is enough (topic 1 has 5 terms -> 5 pairs).
  await request(env.app).get(`/api/courses/${s.courseId}/topics/${s.topicIds[0]}`).set(auth(user.token)).expect(200);
  const one = await start(s.courseId);
  assert.equal(one.status, 201);
  assert.equal(one.body.session.pairs, 5);
  assert.equal(one.body.session.cards.length, 10);
  await request(env.app).post("/api/games/memory/start").send({}).set(auth(user.token)).expect(400);
});

test("memory start: 6 pairs from opened topics only, pairing never leaked", async () => {
  const s = setup();
  const user = await learner(s, [3, 7]); // agentic RAG + protocols
  const session = await startMemory(s, user.token);
  assert.equal(session.status, "active");
  assert.equal(session.pairs, 6);
  assert.equal(session.cards.length, 12);
  assert.deepEqual(session.matched, []);
  assertNoAnswerLeak(session);
  for (const card of session.cards) assert.deepEqual(Object.keys(card).sort(), ["id", "kind", "text"]);
  assert.equal(new Set(session.cards.map((c: { id: string }) => c.id)).size, 12);
  assert.equal(session.cards.filter((c: { kind: string }) => c.kind === "term").length, 6);

  const glossary = GLOSSARIES["ai-agents-for-beginners"];
  const allowed = new Set([...glossary.WcjAARvdL7I, ...glossary["X-Dh9R3Opn8"]].flatMap((p) => [p.term, p.definition]));
  for (const card of session.cards) assert.ok(allowed.has(card.text), `${card.text} is not from an opened topic`);

  // The resume view does not leak it either.
  const view = await request(s.env.app).get(`/api/games/memory/${session.id}`).set(auth(user.token)).expect(200);
  assertNoAnswerLeak(view.body);
  assert.deepEqual(view.body.session.cards, session.cards);
});

test("memory flips: wrong, same-card, unknown and already-matched cards", async () => {
  const s = setup();
  const user = await learner(s);
  const session = await startMemory(s, user.token);
  const key = memoryKey(s.env, session.id);

  const same = await flip(s, user.token, session.id, key[0].term, key[0].term);
  assert.equal(same.status, 400);
  assert.equal(same.body.error.code, "SAME_CARD");
  assert.equal((await flip(s, user.token, session.id, key[0].term, "nope")).status, 400);
  await request(s.env.app)
    .post(`/api/games/memory/${session.id}/flip-pair`)
    .set(auth(user.token))
    .send({ a: key[0].term })
    .expect(400);

  const wrong = await flip(s, user.token, session.id, key[0].term, key[1].definition);
  assert.equal(wrong.status, 200);
  assert.equal(wrong.body.match, false);
  assert.equal(wrong.body.session.mistakes, 1);
  assertNoAnswerLeak(wrong.body);
  // Two terms never match.
  const terms = await flip(s, user.token, session.id, key[0].term, key[1].term);
  assert.equal(terms.body.match, false);
  assert.equal(terms.body.session.mistakes, 2);

  const right = await flip(s, user.token, session.id, key[0].definition, key[0].term);
  assert.equal(right.body.match, true);
  assert.deepEqual(right.body.session.matched, [[key[0].term, key[0].definition]]);
  assert.equal(right.body.session.moves, 3);
  assert.equal(right.body.finished, false);

  const again = await flip(s, user.token, session.id, key[0].term, key[1].definition);
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, "CARD_ALREADY_MATCHED");
  assert.equal((await request(s.env.app).get(`/api/games/memory/${session.id}`).set(auth(user.token))).body.session.mistakes, 2);
});

test("memory finishes only when every pair is matched; score from time and mistakes", async () => {
  const s = setup();
  const user = await learner(s);
  const session = await startMemory(s, user.token);
  const key = memoryKey(s.env, session.id);
  await flip(s, user.token, session.id, key[0].term, key[1].definition);
  await flip(s, user.token, session.id, key[2].term, key[3].definition);
  advance(s.env, 50);

  for (const p of key.slice(0, 5)) {
    const res = await flip(s, user.token, session.id, p.term, p.definition);
    assert.equal(res.body.finished, false);
    assert.equal(res.body.session.status, "active");
    assert.equal(res.body.session.result, null);
  }
  assert.equal(coins(s.env, user.id), 0);

  const last = await flip(s, user.token, session.id, key[5].term, key[5].definition);
  assert.equal(last.body.finished, true);
  const result = last.body.session.result;
  assert.equal(last.body.session.status, "finished");
  assert.equal(result.score, 1000 - 2 * 40 - 3 * 30); // 50 s, 2 mistakes
  assert.equal(result.mistakes, 2);
  assert.equal(result.moves, 8);
  assert.equal(result.coinsAwarded, 8);
  assert.equal(result.newBest, true);
  assert.equal(result.bestScore, 830);
  assert.equal(result.coinsLeftToday, DAILY_COIN_CAP - 8);
  assert.equal(coins(s.env, user.id), 8);

  const after = await flip(s, user.token, session.id, key[0].term, key[0].definition);
  assert.equal(after.status, 409);
  assert.equal(after.body.error.code, "SESSION_NOT_ACTIVE");
});

test("memory: other users cannot see or play my session", async () => {
  const s = setup();
  const me = await learner(s);
  const other = await learner(s);
  const session = await startMemory(s, me.token);
  const key = memoryKey(s.env, session.id);
  await request(s.env.app).get(`/api/games/memory/${session.id}`).set(auth(other.token)).expect(404);
  const res = await flip(s, other.token, session.id, key[0].term, key[0].definition);
  assert.equal(res.status, 404);
  // A memory session is not reachable through the speed endpoints either.
  await request(s.env.app).post(`/api/games/speed/${session.id}/finish`).set(auth(me.token)).expect(404);
});

test("memory: one active session per user; restarting abandons the old one", async () => {
  const s = setup();
  const user = await learner(s);
  const first = await startMemory(s, user.token);
  const second = await startMemory(s, user.token);
  assert.notEqual(first.id, second.id);
  const key = memoryKey(s.env, first.id);
  const res = await flip(s, user.token, first.id, key[0].term, key[0].definition);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, "SESSION_NOT_ACTIVE");
  const rows = s.env.ctx.db
    .prepare("SELECT status FROM game_sessions WHERE user_id = ? ORDER BY id")
    .all(user.id) as Array<{ status: string }>;
  assert.deepEqual(
    rows.map((r) => r.status),
    ["abandoned", "active"],
  );
});

test("memory: an expired session can never be finished for coins", async () => {
  const s = setup();
  const user = await learner(s);
  const session = await startMemory(s, user.token);
  const key = memoryKey(s.env, session.id);
  for (const p of key.slice(0, 5)) await flip(s, user.token, session.id, p.term, p.definition);
  advance(s.env, 10 * 60 + 1);
  const late = await flip(s, user.token, session.id, key[5].term, key[5].definition);
  assert.equal(late.status, 410);
  assert.equal(late.body.error.code, "SESSION_EXPIRED");
  const again = await flip(s, user.token, session.id, key[5].term, key[5].definition);
  assert.equal(again.status, 410);
  const view = await request(s.env.app).get(`/api/games/memory/${session.id}`).set(auth(user.token)).expect(200);
  assert.equal(view.body.session.status, "expired");
  assert.equal(coins(s.env, user.id), 0);
  const summary = await request(s.env.app).get("/api/games/summary").set(auth(user.token)).expect(200);
  assert.equal(summary.body.games.memory.playsToday, 0);
  assert.equal(summary.body.games.memory.activeSessionId, null);
});

// ---------------------------------------------------------------------------- speed

test("speed start: needs a watched topic; questions never carry answers", async () => {
  const s = setup();
  const user = await learner(s, [0]);
  const blocked = await request(s.env.app)
    .post("/api/games/speed/start")
    .set(auth(user.token))
    .send({ courseId: s.courseId });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error.code, "NO_PASSED_TOPICS");

  // Watching is not enough: the speed round reveals right/wrong, so only passed topics count.
  markWatchedOnly(s, user.id, 0);
  const stillBlocked = await request(s.env.app)
    .post("/api/games/speed/start")
    .set(auth(user.token))
    .send({ courseId: s.courseId });
  assert.equal(stillBlocked.status, 409);
  assert.equal(stillBlocked.body.error.code, "NO_PASSED_TOPICS");

  markWatched(s, user.id, 0);
  const session = await startSpeed(s, user.token);
  assertNoAnswerLeak(session);
  assert.equal(session.status, "active");
  assert.equal(session.remainingMs, 60_000);
  assert.equal(session.question.index, 0);
  assert.equal(session.question.options.length, 4);
  assert.equal(session.question.topicTitle, "What are AI agents?");
  assert.equal(session.score, 0);

  const key = speedKey(s.env, session.id);
  const wrong = await answer(s, user.token, session.id, 0, (key[0] + 1) % 4);
  assert.equal(wrong.status, 200);
  assert.equal(wrong.body.correct, false);
  assertNoAnswerLeak(wrong.body); // the correct option is not revealed during the round
  const view = await request(s.env.app).get(`/api/games/speed/${session.id}`).set(auth(user.token)).expect(200);
  assertNoAnswerLeak(view.body);
});

test("speed: streak multiplier, wrong-answer penalty, question order", async () => {
  const s = setup();
  const user = await learner(s, [0]);
  markWatched(s, user.id, 0);
  markWatched(s, user.id, 1);
  const session = await startSpeed(s, user.token);
  const key = speedKey(s.env, session.id);
  const id = session.id;

  const stale = await answer(s, user.token, id, 1, 0);
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, "WRONG_QUESTION_INDEX");

  const wrong = await answer(s, user.token, id, 0, (key[0] + 1) % 4);
  assert.equal(wrong.body.points, 0); // the score never drops below 0
  assert.equal(wrong.body.session.score, 0);

  const expected = [20, 20, 40, 40, 40, 60, 60];
  let total = 0;
  for (let i = 0; i < expected.length; i++) {
    advance(s.env, 1);
    const res = await answer(s, user.token, id, i + 1, key[i + 1]);
    assert.equal(res.body.correct, true);
    assert.equal(res.body.points, expected[i], `answer ${i + 1}`);
    total += expected[i];
    assert.equal(res.body.session.score, total);
    assert.equal(res.body.session.streak, i + 1);
  }
  const miss = await answer(s, user.token, id, 8, (key[8] + 1) % 4);
  assert.equal(miss.body.points, -10);
  assert.equal(miss.body.session.score, total - 10);
  assert.equal(miss.body.session.streak, 0);
  assert.equal(miss.body.session.nextMultiplier, 1);
  assert.equal(miss.body.session.question.index, 9);
});

test("speed: 60 s window with 2 s grace, then the round ends", async () => {
  const s = setup();
  const user = await learner(s, [0]);
  markWatched(s, user.id, 0);
  const session = await startSpeed(s, user.token);
  const key = speedKey(s.env, session.id);

  advance(s.env, 59);
  const inTime = await answer(s, user.token, session.id, 0, key[0]);
  assert.equal(inTime.body.accepted, true);
  assert.equal(inTime.body.session.remainingMs, 1000);

  advance(s.env, 3); // 62 s: still inside the grace
  const grace = await answer(s, user.token, session.id, 1, key[1]);
  assert.equal(grace.body.accepted, true);
  assert.equal(grace.body.session.remainingMs, 0);
  assert.equal(grace.body.finished, false);

  s.env.clock.now = new Date(s.env.clock.now.getTime() + 1); // 62.001 s
  const late = await answer(s, user.token, session.id, 2, key[2]);
  assert.equal(late.status, 200);
  assert.equal(late.body.accepted, false);
  assert.equal(late.body.finished, true);
  assert.equal(late.body.session.status, "finished");
  assert.equal(late.body.session.result.answered, 2);
  assert.equal(late.body.session.result.score, 40);
  assert.equal(late.body.session.question, null);

  const more = await answer(s, user.token, session.id, 2, key[2]);
  assert.equal(more.status, 409);
  // finish is idempotent for a finished round
  const fin = await request(s.env.app).post(`/api/games/speed/${session.id}/finish`).set(auth(user.token)).expect(200);
  assert.equal(fin.body.session.result.score, 40);
});

test("speed: a round not finished within its window expires without coins", async () => {
  const s = setup();
  const user = await learner(s, [0]);
  markWatched(s, user.id, 0);
  const session = await startSpeed(s, user.token);
  const key = speedKey(s.env, session.id);
  for (let i = 0; i < 12; i++) await answer(s, user.token, session.id, i, key[i]);
  advance(s.env, 60 + 2 + 60);
  const res = await request(s.env.app).post(`/api/games/speed/${session.id}/finish`).set(auth(user.token));
  assert.equal(res.status, 410);
  assert.equal(res.body.error.code, "SESSION_EXPIRED");
  const late = await answer(s, user.token, session.id, 12, key[12]);
  assert.equal(late.status, 410);
  assert.equal(coins(s.env, user.id), 0);
});

test("speed: finish pays coins; review shows correct answers only for completed topics", async () => {
  const s = setup();
  const user = await learner(s, [0]);
  // Topic 1 completed (battle won), topic 2 only watched: only topic 1 feeds the round.
  markWatched(s, user.id, 0);
  markWatchedOnly(s, user.id, 1);
  const events: LearningEvent[] = [];
  s.env.ctx.bus.on("learning:event", (e: LearningEvent) => events.push(e));

  const session = await startSpeed(s, user.token);
  const key = speedKey(s.env, session.id);
  const n = 16;
  for (let i = 0; i < n; i++) {
    const choice = i % 4 === 3 ? (key[i] + 1) % 4 : key[i];
    await answer(s, user.token, session.id, i, choice);
  }
  advance(s.env, 30);
  // Early finish is allowed.
  const res = await request(s.env.app).post(`/api/games/speed/${session.id}/finish`).set(auth(user.token)).expect(200);
  const result = res.body.session.result;
  assert.equal(res.body.session.status, "finished");
  assert.equal(result.answered, n);
  assert.equal(result.correctCount, 12);
  assert.equal(result.bestStreak, 3);
  // per block of 4: 20 + 20 + 40 - 10 = 70
  assert.equal(result.score, 4 * 70);
  assert.equal(result.coinsAwarded, 2);
  assert.equal(result.review.length, 4);
  const stored = JSON.parse(
    (s.env.ctx.db.prepare("SELECT state_json FROM game_sessions WHERE id = ?").get(session.id) as { state_json: string })
      .state_json,
  ) as { questions: Array<{ topicId: number; correctIndex: number }> };
  for (const [k, item] of result.review.entries()) {
    const q = stored.questions[k * 4 + 3];
    assert.equal(item.topicId, q.topicId);
    assert.equal(q.topicId, s.topicIds[0]);
    assert.equal(item.correctIndex, q.correctIndex);
  }
  assert.equal(coins(s.env, user.id), 2);
  assert.deepEqual(events, [{ userId: user.id, kind: "mini_game_finished", courseId: s.courseId }]);
});

test("speed: other users cannot play my round", async () => {
  const s = setup();
  const me = await learner(s, [0]);
  const other = await learner(s, [0]);
  markWatched(s, me.id, 0);
  const session = await startSpeed(s, me.token);
  assert.equal((await answer(s, other.token, session.id, 0, 0)).status, 404);
  await request(s.env.app).post(`/api/games/speed/${session.id}/finish`).set(auth(other.token)).expect(404);
  await request(s.env.app).get(`/api/games/speed/${session.id}`).set(auth(other.token)).expect(404);
  await request(s.env.app).get(`/api/games/memory/${session.id}`).set(auth(me.token)).expect(404);
});

// ---------------------------------------------------------------------------- rewards

test("daily coin cap across mini games, reset on the next Tashkent day", async () => {
  const s = setup();
  const user = await learner(s);
  markWatched(s, user.id, 0);

  const first = await playMemory(s, user.token);
  assert.equal(first.session.result.score, 1000);
  assert.equal(first.session.result.coinsAwarded, 10);
  const second = await playMemory(s, user.token);
  assert.equal(second.session.result.coinsAwarded, 5);
  assert.equal(second.session.result.coinsLeftToday, 0);
  const third = await playMemory(s, user.token);
  assert.equal(third.session.result.coinsAwarded, 0);
  assert.equal(third.session.result.newBest, false);

  // The speed round shares the cap.
  const speed = await startSpeed(s, user.token);
  const key = speedKey(s.env, speed.id);
  for (let i = 0; i < 10; i++) await answer(s, user.token, speed.id, i, key[i]);
  const fin = await request(s.env.app).post(`/api/games/speed/${speed.id}/finish`).set(auth(user.token)).expect(200);
  assert.ok(fin.body.session.result.score >= 100);
  assert.equal(fin.body.session.result.coinsAwarded, 0);
  assert.equal(coins(s.env, user.id), DAILY_COIN_CAP);

  const summary = await request(s.env.app).get("/api/games/summary").set(auth(user.token)).expect(200);
  assert.deepEqual(summary.body.coins, { cap: 15, earnedToday: 15, leftToday: 0, pointsPerCoin: 100 });
  assert.equal(summary.body.games.memory.playsToday, 3);
  assert.equal(summary.body.games.memory.coinsToday, 15);
  assert.equal(summary.body.games.memory.bestScore, 1000);
  assert.equal(summary.body.games.speed.playsToday, 1);

  // 19:00 UTC = 00:00 Tashkent next day.
  s.env.clock.now = new Date("2026-03-10T19:00:00Z");
  const nextDay = await playMemory(s, user.token);
  assert.equal(nextDay.session.result.coinsAwarded, 10);
  assert.equal(coins(s.env, user.id), DAILY_COIN_CAP + 10);
});

test("summary: per-course readiness and per-game stats", async () => {
  const s = setup();
  const fresh = await registerUser(s.env);
  const empty = await request(s.env.app).get("/api/games/summary").set(auth(fresh.token)).expect(200);
  assert.deepEqual(empty.body.courses, []);
  assert.deepEqual(empty.body.games.memory, {
    bestScore: null,
    bestToday: null,
    weekBest: null,
    playsToday: 0,
    coinsToday: 0,
    activeSessionId: null,
  });

  const user = await learner(s, [0]);
  markWatched(s, user.id, 0);
  const active = await startMemory(s, user.token);
  const summary = await request(s.env.app).get("/api/games/summary").set(auth(user.token)).expect(200);
  assert.deepEqual(summary.body.courses, [
    {
      id: s.courseId,
      title: "AI Agents for Beginners",
      watchedTopics: 1,
      passedTopics: 1,
      memoryPairs: 5,
      memoryAvailable: true,
      memoryReady: true,
      speedReady: true,
    },
  ]);
  assert.equal(summary.body.games.memory.activeSessionId, active.id);
});

test("weekly leaderboard: best score per user this Tashkent week + me", async () => {
  const s = setup();
  const a = await learner(s);
  const b = await learner(s);
  const c = await learner(s);
  const outsider = await learner(s);

  // Last week (Monday 2026-03-02): a huge score that must not count this week.
  s.env.clock.now = new Date("2026-03-04T06:00:00Z");
  await playMemory(s, c.token, { seconds: 5 });
  s.env.clock.now = new Date("2026-03-10T06:00:00Z");

  await playMemory(s, a.token, { mistakes: 3, seconds: 10 }); // 880
  await playMemory(s, a.token, { mistakes: 1, seconds: 10 }); // 960 (best)
  await playMemory(s, b.token, { mistakes: 0, seconds: 10 }); // 1000
  await playMemory(s, c.token, { mistakes: 5, seconds: 10 }); // 800

  const res = await request(s.env.app).get("/api/games/leaderboard?game=memory&period=week").set(auth(c.token)).expect(200);
  assert.equal(res.body.weekStart, "2026-03-09");
  assert.equal(res.body.weekEnd, "2026-03-15");
  assert.deepEqual(
    res.body.entries.map((e: { userId: number; score: number; position: number }) => [e.position, e.userId, e.score]),
    [
      [1, b.id, 1000],
      [2, a.id, 960],
      [3, c.id, 800],
    ],
  );
  assert.deepEqual(res.body.me, { position: 3, score: 800 });

  const none = await request(s.env.app).get("/api/games/leaderboard?game=memory").set(auth(outsider.token)).expect(200);
  assert.equal(none.body.me, null);
  const speed = await request(s.env.app).get("/api/games/leaderboard?game=speed").set(auth(a.token)).expect(200);
  assert.deepEqual(speed.body.entries, []);
  await request(s.env.app).get("/api/games/leaderboard?game=chess").set(auth(a.token)).expect(400);
  await request(s.env.app).get("/api/games/leaderboard?game=memory&period=year").set(auth(a.token)).expect(400);
});

test("speed: an empty start -> finish does not count as a played game (no quest farming)", async () => {
  const s = setup();
  const user = await learner(s, [0]);
  markWatched(s, user.id, 0);
  const events: LearningEvent[] = [];
  s.env.ctx.bus.on("learning:event", (e: LearningEvent) => events.push(e));
  for (let i = 0; i < 3; i++) {
    const session = await startSpeed(s, user.token);
    await request(s.env.app).post(`/api/games/speed/${session.id}/finish`).set(auth(user.token)).expect(200);
  }
  assert.deepEqual(events, []);
});
