import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { auth, makeTestEnv, registerUser, type TestEnv } from "./helpers.ts";
import { CODE_PATTERN, generateCertificateCode } from "../src/modules/certificates/service.ts";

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

/** Mark topics completed directly (same rule as progress: completed_at set). */
function completeTopics(env: TestEnv, userId: number, ids: number[]) {
  const at = env.clock.now.toISOString();
  for (const id of ids) {
    env.ctx.db
      .prepare(
        `INSERT INTO topic_progress (user_id, topic_id, best_score, completed_at) VALUES (?, ?, 100, ?)
         ON CONFLICT (user_id, topic_id) DO UPDATE SET completed_at = excluded.completed_at`,
      )
      .run(userId, id, at);
  }
}

async function setup() {
  const env = makeTestEnv();
  const user = await registerUser(env);
  const courseId = courseIdBySlug(env, "python-asoslari");
  await request(env.app).post(`/api/courses/${courseId}/enroll`).set(auth(user.token)).expect(201);
  return { env, user, courseId, topics: topicIds(env, courseId) };
}

test("generated codes match the public format and differ", () => {
  const codes = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const c = generateCertificateCode();
    assert.match(c, CODE_PATTERN);
    codes.add(c);
  }
  assert.equal(codes.size, 200);
});

test("certificate endpoints require auth (except public verify)", async () => {
  const env = makeTestEnv();
  assert.equal((await request(env.app).get("/api/courses/1/certificate")).status, 401);
  assert.equal((await request(env.app).post("/api/courses/1/certificate")).status, 401);
});

test("not completed course -> 403 COURSE_NOT_COMPLETED with counts; GET -> 404", async () => {
  const { env, user, courseId, topics } = await setup();

  let res = await request(env.app).post(`/api/courses/${courseId}/certificate`).set(auth(user.token));
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, "COURSE_NOT_COMPLETED");
  assert.deepEqual(res.body.error.details, { completedTopics: 0, topicCount: topics.length });

  completeTopics(env, user.id, topics.slice(0, topics.length - 1));
  res = await request(env.app).post(`/api/courses/${courseId}/certificate`).set(auth(user.token));
  assert.equal(res.status, 403);
  assert.deepEqual(res.body.error.details, { completedTopics: topics.length - 1, topicCount: topics.length });

  // A topic row without completed_at does not count.
  env.ctx.db
    .prepare("INSERT INTO topic_progress (user_id, topic_id, best_score, completed_at) VALUES (?, ?, 40, NULL)")
    .run(user.id, topics.at(-1)!);
  res = await request(env.app).post(`/api/courses/${courseId}/certificate`).set(auth(user.token));
  assert.equal(res.status, 403);

  res = await request(env.app).get(`/api/courses/${courseId}/certificate`).set(auth(user.token));
  assert.equal(res.status, 404);
  assert.equal(res.body.error.code, "NOT_FOUND");
  const count = env.ctx.db.prepare("SELECT COUNT(*) AS n FROM certificates").get() as { n: number };
  assert.equal(count.n, 0);
});

test("unknown course -> 404, bad id -> 400", async () => {
  const { env, user } = await setup();
  assert.equal((await request(env.app).post("/api/courses/9999/certificate").set(auth(user.token))).status, 404);
  assert.equal((await request(env.app).get("/api/courses/9999/certificate").set(auth(user.token))).status, 404);
  assert.equal((await request(env.app).post("/api/courses/abc/certificate").set(auth(user.token))).status, 400);
});

test("completed course -> issues certificate (201), idempotent (200), GET returns it", async () => {
  const { env, user, courseId, topics } = await setup();
  completeTopics(env, user.id, topics);

  const first = await request(env.app).post(`/api/courses/${courseId}/certificate`).set(auth(user.token));
  assert.equal(first.status, 201);
  const cert = first.body.certificate;
  assert.deepEqual(Object.keys(cert).sort(), ["code", "course", "issuedAt", "recipient", "verifyUrl"]);
  assert.match(cert.code, CODE_PATTERN);
  assert.equal(cert.issuedAt, env.clock.now.toISOString());
  assert.deepEqual(cert.course, { id: courseId, title: "Python asoslari" });
  assert.deepEqual(cert.recipient, { displayName: user.username });
  assert.equal(cert.verifyUrl, `/verify/${cert.code}`);

  const again = await request(env.app).post(`/api/courses/${courseId}/certificate`).set(auth(user.token));
  assert.equal(again.status, 200);
  assert.deepEqual(again.body.certificate, cert);

  const got = await request(env.app).get(`/api/courses/${courseId}/certificate`).set(auth(user.token));
  assert.equal(got.status, 200);
  assert.deepEqual(got.body.certificate, cert);

  const count = env.ctx.db.prepare("SELECT COUNT(*) AS n FROM certificates").get() as { n: number };
  assert.equal(count.n, 1);
});

test("public verify works without auth and leaks no email or user id", async () => {
  const { env, user, courseId, topics } = await setup();
  completeTopics(env, user.id, topics);
  const issued = await request(env.app).post(`/api/courses/${courseId}/certificate`).set(auth(user.token));
  const code = issued.body.certificate.code as string;

  const res = await request(env.app).get(`/api/certificates/${code}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, {
    valid: true,
    certificate: {
      code,
      issuedAt: issued.body.certificate.issuedAt,
      course: { title: "Python asoslari" },
      recipient: { displayName: user.username },
    },
  });
  const raw = JSON.stringify(res.body);
  assert.ok(!raw.includes("@test.uz"), "email must not leak");
  assert.ok(!/"(userId|user_id|id|email)"/.test(raw), "no ids or email keys");

  // Grouped / lower-case input is accepted too.
  const grouped = `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`.toLowerCase();
  const res2 = await request(env.app).get(`/api/certificates/${grouped}`);
  assert.equal(res2.status, 200);
  assert.equal(res2.body.certificate.code, code);
});

test("unknown code -> 404, invalid code format -> 400", async () => {
  const env = makeTestEnv();
  const unknown = generateCertificateCode();
  const res = await request(env.app).get(`/api/certificates/${unknown}`);
  assert.equal(res.status, 404);
  assert.equal(res.body.error.code, "NOT_FOUND");

  for (const bad of ["abc", "IIIIOOOO0000", "ABCDEFGHJKLMN", "A".repeat(40), "ABCD%27EFGH"]) {
    const r = await request(env.app).get(`/api/certificates/${encodeURIComponent(bad)}`);
    assert.equal(r.status, 400, `expected 400 for ${bad}`);
    assert.equal(r.body.error.code, "BAD_REQUEST");
  }
});

test("another user's certificate is not returned for their own course", async () => {
  const { env, user, courseId, topics } = await setup();
  completeTopics(env, user.id, topics);
  const issued = await request(env.app).post(`/api/courses/${courseId}/certificate`).set(auth(user.token));
  assert.equal(issued.status, 201);

  const other = await registerUser(env);
  await request(env.app).post(`/api/courses/${courseId}/enroll`).set(auth(other.token)).expect(201);
  const got = await request(env.app).get(`/api/courses/${courseId}/certificate`).set(auth(other.token));
  assert.equal(got.status, 404);
  const post = await request(env.app).post(`/api/courses/${courseId}/certificate`).set(auth(other.token));
  assert.equal(post.status, 403);
  assert.deepEqual(post.body.error.details, { completedTopics: 0, topicCount: topics.length });

  // Once the other user completes it too, they get their own, different code.
  completeTopics(env, other.id, topics);
  const own = await request(env.app).post(`/api/courses/${courseId}/certificate`).set(auth(other.token));
  assert.equal(own.status, 201);
  assert.notEqual(own.body.certificate.code, issued.body.certificate.code);
  assert.equal(own.body.certificate.recipient.displayName, other.username);
});

test("completion outlives unenroll; an issued certificate survives new topics", async () => {
  const { env, user, courseId, topics } = await setup();
  completeTopics(env, user.id, topics);
  await request(env.app).delete(`/api/courses/${courseId}/enroll`).set(auth(user.token)).expect(204);
  const issued = await request(env.app).post(`/api/courses/${courseId}/certificate`).set(auth(user.token));
  assert.equal(issued.status, 201);

  env.ctx.db
    .prepare(
      "INSERT INTO topics (course_id, position, title, video_url, summary, duration_sec) VALUES (?, 99, 'Yangi', 'https://youtu.be/dQw4w9WgXcQ', 'x', 60)",
    )
    .run(courseId);
  const again = await request(env.app).post(`/api/courses/${courseId}/certificate`).set(auth(user.token));
  assert.equal(again.status, 200);
  assert.equal(again.body.certificate.code, issued.body.certificate.code);
});

test("public verify is rate limited per IP", async () => {
  const env = makeTestEnv();
  env.ctx.config.rateLimitEnabled = true;
  const code = generateCertificateCode();
  const statuses: number[] = [];
  for (let i = 0; i < 12; i++) statuses.push((await request(env.app).get(`/api/certificates/${code}`)).status);
  assert.deepEqual(statuses.slice(0, 10), Array(10).fill(404));
  assert.equal(statuses[10], 429);
  assert.equal(statuses[11], 429);
});
