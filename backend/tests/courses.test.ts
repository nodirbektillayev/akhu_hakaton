import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { advance, auth, makeTestEnv, registerUser, type TestEnv } from "./helpers.ts";

function courseIdBySlug(env: TestEnv, slug: string): number {
  return (env.ctx.db.prepare("SELECT id FROM courses WHERE slug = ?").get(slug) as { id: number }).id;
}

function topicIds(env: TestEnv, courseId: number): number[] {
  return (
    env.ctx.db.prepare("SELECT id FROM topics WHERE course_id = ? ORDER BY position").all(courseId) as Array<{
      id: number;
    }>
  ).map((r) => r.id);
}

test("courses endpoints require auth", async () => {
  const env = makeTestEnv();
  assert.equal((await request(env.app).get("/api/courses")).status, 401);
  assert.equal((await request(env.app).get("/api/courses/1")).status, 401);
  assert.equal((await request(env.app).post("/api/courses/1/enroll")).status, 401);
  assert.equal((await request(env.app).delete("/api/courses/1/enroll")).status, 401);
  assert.equal((await request(env.app).get("/api/courses/1/topics/1")).status, 401);
});

test("GET /api/courses splits enrolled and all with card fields", async () => {
  const env = makeTestEnv();
  const { token } = await registerUser(env);
  const python = courseIdBySlug(env, "python-asoslari");
  const web = courseIdBySlug(env, "web-dasturlash");

  const before = await request(env.app).get("/api/courses").set(auth(token));
  assert.equal(before.status, 200);
  assert.deepEqual(before.body.enrolled, []);
  assert.equal(before.body.all.length, 3);
  const card = before.body.all.find((c: { id: number }) => c.id === python);
  assert.deepEqual(Object.keys(card).sort(), [
    "completedTopics",
    "coverUrl",
    "description",
    "enrolled",
    "id",
    "level",
    "progressPercent",
    "slug",
    "studentsCount",
    "title",
    "topicCount",
    "totalDurationSec",
  ]);
  assert.equal(card.slug, "python-asoslari");
  assert.equal(card.topicCount, 4);
  assert.equal(card.totalDurationSec, 540 + 600 + 660 + 720);
  assert.equal(card.studentsCount, 0);
  assert.equal(card.enrolled, false);
  assert.equal(card.progressPercent, 0);
  assert.equal(card.completedTopics, 0);

  await request(env.app).post(`/api/courses/${python}/enroll`).set(auth(token)).expect(201);
  advance(env, 10);
  await request(env.app).post(`/api/courses/${web}/enroll`).set(auth(token)).expect(201);

  const after = await request(env.app).get("/api/courses").set(auth(token));
  assert.equal(after.status, 200);
  // most recently enrolled first
  assert.deepEqual(
    after.body.enrolled.map((c: { id: number }) => c.id),
    [web, python],
  );
  assert.ok(after.body.enrolled.every((c: { enrolled: boolean }) => c.enrolled));
  assert.equal(after.body.all.length, 3);
  const flags = Object.fromEntries(after.body.all.map((c: { id: number; enrolled: boolean }) => [c.id, c.enrolled]));
  assert.equal(flags[python], true);
  assert.equal(flags[web], true);
  assert.equal(flags[courseIdBySlug(env, "algoritmlar")], false);
  assert.equal(after.body.all.find((c: { id: number }) => c.id === python).studentsCount, 1);
});

test("studentsCount counts all users, enrolled flag is per user", async () => {
  const env = makeTestEnv();
  const a = await registerUser(env);
  const b = await registerUser(env);
  const python = courseIdBySlug(env, "python-asoslari");
  await request(env.app).post(`/api/courses/${python}/enroll`).set(auth(a.token)).expect(201);
  await request(env.app).post(`/api/courses/${python}/enroll`).set(auth(b.token)).expect(201);

  const third = await registerUser(env);
  const res = await request(env.app).get(`/api/courses/${python}`).set(auth(third.token));
  assert.equal(res.status, 200);
  assert.equal(res.body.studentsCount, 2);
  assert.equal(res.body.enrolled, false);
});

test("enroll is idempotent; unenroll returns 204; unknown course 404", async () => {
  const env = makeTestEnv();
  const { token, id } = await registerUser(env);
  const python = courseIdBySlug(env, "python-asoslari");

  const first = await request(env.app).post(`/api/courses/${python}/enroll`).set(auth(token));
  assert.equal(first.status, 201);
  assert.equal(first.body.course.enrolled, true);
  const second = await request(env.app).post(`/api/courses/${python}/enroll`).set(auth(token));
  assert.equal(second.status, 200);
  assert.equal(second.body.course.enrolled, true);
  const n = env.ctx.db.prepare("SELECT COUNT(*) AS n FROM enrollments WHERE user_id = ?").get(id) as { n: number };
  assert.equal(n.n, 1);

  const del = await request(env.app).delete(`/api/courses/${python}/enroll`).set(auth(token));
  assert.equal(del.status, 204);
  const list = await request(env.app).get("/api/courses").set(auth(token));
  assert.deepEqual(list.body.enrolled, []);
  // unenroll again is still 204
  await request(env.app).delete(`/api/courses/${python}/enroll`).set(auth(token)).expect(204);

  await request(env.app).post("/api/courses/9999/enroll").set(auth(token)).expect(404);
  await request(env.app).delete("/api/courses/9999/enroll").set(auth(token)).expect(404);
  await request(env.app).post("/api/courses/abc/enroll").set(auth(token)).expect(400);
});

test("GET /api/courses/:id returns ordered topics without video/summary", async () => {
  const env = makeTestEnv();
  const { token } = await registerUser(env);
  const python = courseIdBySlug(env, "python-asoslari");

  const res = await request(env.app).get(`/api/courses/${python}`).set(auth(token));
  assert.equal(res.status, 200);
  assert.equal(res.body.id, python);
  assert.equal(res.body.title, "Python asoslari");
  assert.equal(res.body.topics.length, 4);
  assert.deepEqual(
    res.body.topics.map((t: { position: number }) => t.position),
    [1, 2, 3, 4],
  );
  assert.deepEqual(
    res.body.topics.map((t: { id: number }) => t.id),
    topicIds(env, python),
  );
  for (const t of res.body.topics) {
    assert.deepEqual(Object.keys(t).sort(), ["bestScore", "completed", "durationSec", "id", "position", "title"]);
    assert.equal(t.completed, false);
    assert.equal(t.bestScore, null);
  }
  assert.equal(JSON.stringify(res.body).includes("videos.example.com"), false);

  await request(env.app).get("/api/courses/9999").set(auth(token)).expect(404);
});

test("topic detail: 403 when not enrolled, 404 on mismatch, prev/next navigation", async () => {
  const env = makeTestEnv();
  const { token } = await registerUser(env);
  const python = courseIdBySlug(env, "python-asoslari");
  const web = courseIdBySlug(env, "web-dasturlash");
  const [t1, t2, , t4] = topicIds(env, python);
  const webTopic = topicIds(env, web)[0];

  const denied = await request(env.app).get(`/api/courses/${python}/topics/${t1}`).set(auth(token));
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, "FORBIDDEN");
  assert.equal(denied.body.videoUrl, undefined);

  await request(env.app).post(`/api/courses/${python}/enroll`).set(auth(token)).expect(201);

  const first = await request(env.app).get(`/api/courses/${python}/topics/${t1}`).set(auth(token));
  assert.equal(first.status, 200);
  assert.equal(first.body.id, t1);
  assert.equal(first.body.courseId, python);
  assert.equal(first.body.position, 1);
  assert.match(first.body.videoUrl, /^https:\/\//);
  assert.ok(first.body.summary.length > 20);
  assert.equal(first.body.durationSec, 540);
  assert.equal(first.body.completed, false);
  assert.equal(first.body.bestScore, null);
  assert.equal(first.body.prevTopicId, null);
  assert.equal(first.body.nextTopicId, t2);
  assert.equal(first.body.fallbackQuizJson, undefined);
  assert.equal(JSON.stringify(first.body).includes("correctIndex"), false);

  const last = await request(env.app).get(`/api/courses/${python}/topics/${t4}`).set(auth(token));
  assert.equal(last.body.nextTopicId, null);
  assert.equal(typeof last.body.prevTopicId, "number");

  // topic from another course through an enrolled course -> 404
  await request(env.app).get(`/api/courses/${python}/topics/${webTopic}`).set(auth(token)).expect(404);
  // topic of python through the (not enrolled) web course -> 403
  await request(env.app).get(`/api/courses/${web}/topics/${t1}`).set(auth(token)).expect(403);
  await request(env.app).get(`/api/courses/${python}/topics/99999`).set(auth(token)).expect(404);
  await request(env.app).get(`/api/courses/9999/topics/${t1}`).set(auth(token)).expect(404);

  // after unenrolling access is revoked again
  await request(env.app).delete(`/api/courses/${python}/enroll`).set(auth(token)).expect(204);
  await request(env.app).get(`/api/courses/${python}/topics/${t1}`).set(auth(token)).expect(403);
});

test("progress appears in list and detail after completing a topic", async () => {
  const env = makeTestEnv();
  const { token, id } = await registerUser(env);
  const python = courseIdBySlug(env, "python-asoslari");
  const [t1] = topicIds(env, python);
  await request(env.app).post(`/api/courses/${python}/enroll`).set(auth(token)).expect(201);
  env.ctx.db
    .prepare("INSERT INTO topic_progress (user_id, topic_id, best_score, completed_at) VALUES (?, ?, 100, ?)")
    .run(id, t1, env.clock.now.toISOString());

  const list = await request(env.app).get("/api/courses").set(auth(token));
  const card = list.body.enrolled[0];
  assert.equal(card.completedTopics, 1);
  assert.equal(card.progressPercent, 25);

  const detail = await request(env.app).get(`/api/courses/${python}`).set(auth(token));
  assert.equal(detail.body.progressPercent, 25);
  assert.equal(detail.body.topics[0].completed, true);
  assert.equal(detail.body.topics[0].bestScore, 100);

  // not enrolled -> progressPercent is 0 even though history is kept
  await request(env.app).delete(`/api/courses/${python}/enroll`).set(auth(token)).expect(204);
  const unenrolled = await request(env.app).get(`/api/courses/${python}`).set(auth(token));
  assert.equal(unenrolled.body.progressPercent, 0);
  // re-enrolling restores progress
  await request(env.app).post(`/api/courses/${python}/enroll`).set(auth(token)).expect(201);
  const back = await request(env.app).get(`/api/courses/${python}`).set(auth(token));
  assert.equal(back.body.progressPercent, 25);
});

test("unmatched /api/courses subpaths fall through to the 404 handler", async () => {
  const env = makeTestEnv();
  const res = await request(env.app).get("/api/courses/1/something-else");
  assert.equal(res.status, 404);
});

test("unenrolled course detail hides topic progress; re-enrolling shows it again", async () => {
  const env = makeTestEnv();
  const { token, id } = await registerUser(env);
  const python = courseIdBySlug(env, "python-asoslari");
  const [t1, t2] = topicIds(env, python);
  await request(env.app).post(`/api/courses/${python}/enroll`).set(auth(token)).expect(201);
  env.ctx.db
    .prepare("INSERT INTO topic_progress (user_id, topic_id, best_score, completed_at) VALUES (?, ?, 100, ?)")
    .run(id, t1, env.clock.now.toISOString());
  env.ctx.db
    .prepare("INSERT INTO topic_progress (user_id, topic_id, best_score, completed_at) VALUES (?, ?, 40, NULL)")
    .run(id, t2);

  await request(env.app).delete(`/api/courses/${python}/enroll`).set(auth(token)).expect(204);
  const off = await request(env.app).get(`/api/courses/${python}`).set(auth(token));
  assert.equal(off.status, 200);
  assert.equal(off.body.enrolled, false);
  assert.equal(off.body.completedTopics, 0);
  assert.equal(off.body.progressPercent, 0);
  for (const topic of off.body.topics) {
    assert.equal(topic.completed, false);
    assert.equal(topic.bestScore, null);
  }
  // never-enrolled users see the same
  const other = await registerUser(env);
  const fresh = await request(env.app).get(`/api/courses/${python}`).set(auth(other.token));
  assert.ok(fresh.body.topics.every((t: { completed: boolean; bestScore: unknown }) => !t.completed && t.bestScore === null));

  // progress is kept in the DB and shown again after re-enrolling
  await request(env.app).post(`/api/courses/${python}/enroll`).set(auth(token)).expect(201);
  const back = await request(env.app).get(`/api/courses/${python}`).set(auth(token));
  assert.equal(back.body.topics[0].completed, true);
  assert.equal(back.body.topics[0].bestScore, 100);
  assert.equal(back.body.topics[1].completed, false);
  assert.equal(back.body.topics[1].bestScore, 40);
});
