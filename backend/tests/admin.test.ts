import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { auth, makeTestEnv, registerUser, type TestEnv } from "./helpers.ts";
import { grantAdmin } from "../src/modules/admin/roles.ts";
import { setPlaylistFetcher, uniqueSlug } from "../src/modules/admin/service.ts";
import { parsePlaylistHtml, parsePlaylistId } from "../src/modules/admin/youtube.ts";

async function setupAdmin() {
  const env = makeTestEnv();
  const admin = await registerUser(env);
  assert.ok(grantAdmin(env.ctx.db, admin.username));
  const user = await registerUser(env);
  return { env, admin, user };
}

async function createCourse(env: TestEnv, token: string, body: Record<string, unknown> = {}) {
  const res = await request(env.app)
    .post("/api/admin/courses")
    .set(auth(token))
    .send({ title: "Yangi kurs", description: "Tavsif", level: "beginner", ...body });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.course as { id: number; slug: string; published: boolean; topicCount: number };
}

async function addTopic(env: TestEnv, token: string, courseId: number, n: number) {
  const res = await request(env.app)
    .post(`/api/admin/courses/${courseId}/topics`)
    .set(auth(token))
    .send({ title: `Dars ${n}`, youtubeUrl: `https://youtu.be/vid${String(n).padStart(8, "0")}`, summary: "Mazmun", durationSec: 60 });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.topic as { id: number; position: number; videoId: string; videoUrl: string };
}

/* ---------------- access control ---------------- */
test("admin API: 401 without a token, 403 for a normal user, role re-read every request", async () => {
  const { env, admin, user } = await setupAdmin();
  assert.equal((await request(env.app).get("/api/admin/stats")).status, 401);
  assert.equal((await request(env.app).get("/api/admin/courses")).status, 401);

  for (const [method, path] of [
    ["get", "/api/admin/stats"],
    ["get", "/api/admin/courses"],
    ["post", "/api/admin/courses"],
    ["patch", "/api/admin/courses/1"],
    ["delete", "/api/admin/topics/1"],
    ["post", "/api/admin/courses/1/import-playlist"],
  ] as const) {
    const res = await request(env.app)[method](path).set(auth(user.token)).send({});
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.equal(res.body.error.code, "FORBIDDEN");
  }

  assert.equal((await request(env.app).get("/api/admin/stats").set(auth(admin.token))).status, 200);
  // Revoking the role takes effect immediately, with the same token.
  env.ctx.db.prepare("UPDATE users SET role = 'user' WHERE id = ?").run(admin.id);
  assert.equal((await request(env.app).get("/api/admin/stats").set(auth(admin.token))).status, 403);
});

test("role is part of the user payload (/auth/me, login, register)", async () => {
  const { env, admin, user } = await setupAdmin();
  let res = await request(env.app).get("/api/auth/me").set(auth(admin.token));
  assert.equal(res.body.user.role, "admin");
  res = await request(env.app).get("/api/auth/me").set(auth(user.token));
  assert.equal(res.body.user.role, "user");
  res = await request(env.app).post("/api/auth/login").send({ login: admin.username, password: "password123" });
  assert.equal(res.status, 200);
  assert.equal(res.body.user.role, "admin");
  res = await request(env.app)
    .post("/api/auth/register")
    .send({ username: "fresh_one", email: "fresh_one@test.uz", password: "password123", displayName: "Fresh" });
  assert.equal(res.body.user.role, "user");
});

test("the role column only accepts user/admin", () => {
  const env = makeTestEnv();
  assert.throws(() =>
    env.ctx.db
      .prepare("INSERT INTO users (username, email, password_hash, display_name, created_at, role) VALUES ('x1', 'x1@t.uz', '', 'x', '2026-01-01', 'root')")
      .run(),
  );
});

/* ---------------- courses CRUD ---------------- */
test("course CRUD: create (unpublished by default, with channels), list, patch, delete", async () => {
  const { env, admin } = await setupAdmin();
  const course = await createCourse(env, admin.token, { title: "Oʻzbek tili: Boshlang'ich!" });
  assert.equal(course.published, false);
  assert.equal(course.slug, "ozbek-tili-boshlangich");
  const channels = env.ctx.db.prepare("SELECT name FROM channels WHERE course_id = ? ORDER BY position").all(course.id) as Array<{ name: string }>;
  assert.deepEqual(channels.map((c) => c.name), ["Umumiy", "Savol-javob"]);

  // Same title -> unique slug.
  const twin = await createCourse(env, admin.token, { title: "Oʻzbek tili: Boshlang'ich!" });
  assert.equal(twin.slug, "ozbek-tili-boshlangich-2");

  let res = await request(env.app).get("/api/admin/courses").set(auth(admin.token));
  assert.equal(res.status, 200);
  const listed = res.body.courses.find((c: { id: number }) => c.id === course.id);
  assert.equal(listed.published, false);
  assert.equal(listed.topicCount, 0);
  assert.equal(listed.enrolledCount, 0);
  assert.ok(res.body.courses.length >= 4, "seed courses are listed too");

  res = await request(env.app)
    .patch(`/api/admin/courses/${course.id}`)
    .set(auth(admin.token))
    .send({ title: "Yangilangan", level: "advanced", coverUrl: "https://example.com/c.jpg", published: true });
  assert.equal(res.status, 200);
  assert.equal(res.body.course.title, "Yangilangan");
  assert.equal(res.body.course.level, "advanced");
  assert.equal(res.body.course.coverUrl, "https://example.com/c.jpg");
  assert.equal(res.body.course.published, true);

  res = await request(env.app).patch(`/api/admin/courses/${course.id}`).set(auth(admin.token)).send({ coverUrl: "" });
  assert.equal(res.body.course.coverUrl, null);

  // Validation
  res = await request(env.app).post("/api/admin/courses").set(auth(admin.token)).send({ title: "" });
  assert.equal(res.status, 400);
  res = await request(env.app).post("/api/admin/courses").set(auth(admin.token)).send({ title: "X", level: "expert" });
  assert.equal(res.status, 400);
  res = await request(env.app).post("/api/admin/courses").set(auth(admin.token)).send({ title: "X", coverUrl: "javascript:alert(1)" });
  assert.equal(res.status, 400);
  res = await request(env.app).patch(`/api/admin/courses/${course.id}`).set(auth(admin.token)).send({});
  assert.equal(res.status, 400);
  res = await request(env.app).patch("/api/admin/courses/99999").set(auth(admin.token)).send({ title: "Y" });
  assert.equal(res.status, 404);

  res = await request(env.app).delete(`/api/admin/courses/${course.id}`).set(auth(admin.token));
  assert.equal(res.status, 204);
  assert.equal(env.ctx.db.prepare("SELECT COUNT(*) AS n FROM channels WHERE course_id = ?").get(course.id)!.n, 0);
  res = await request(env.app).delete(`/api/admin/courses/${course.id}`).set(auth(admin.token));
  assert.equal(res.status, 404);
});

test("course delete is refused (409) once someone enrolled or made progress", async () => {
  const { env, admin, user } = await setupAdmin();
  const course = await createCourse(env, admin.token, { published: true });
  const topic = await addTopic(env, admin.token, course.id, 1);
  await request(env.app).post(`/api/courses/${course.id}/enroll`).set(auth(user.token)).expect(201);

  let res = await request(env.app).delete(`/api/admin/courses/${course.id}`).set(auth(admin.token));
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, "CONFLICT");

  // Progress survives unenroll and still blocks deletion.
  env.ctx.db
    .prepare("INSERT INTO topic_progress (user_id, topic_id, best_score, completed_at) VALUES (?, ?, 100, ?)")
    .run(user.id, topic.id, "2026-03-10T06:00:00Z");
  await request(env.app).delete(`/api/courses/${course.id}/enroll`).set(auth(user.token)).expect(204);
  res = await request(env.app).delete(`/api/admin/courses/${course.id}`).set(auth(admin.token));
  assert.equal(res.status, 409);
  assert.ok(env.ctx.db.prepare("SELECT 1 FROM courses WHERE id = ?").get(course.id));
});

/* ---------------- published flag in the public catalog ---------------- */
test("unpublished courses are hidden from the catalog and cannot be enrolled (admins still see them)", async () => {
  const { env, admin, user } = await setupAdmin();
  const course = await createCourse(env, admin.token); // unpublished

  let res = await request(env.app).get("/api/courses").set(auth(user.token));
  assert.ok(!res.body.all.some((c: { id: number }) => c.id === course.id));
  res = await request(env.app).get(`/api/courses/${course.id}`).set(auth(user.token));
  assert.equal(res.status, 404);
  res = await request(env.app).post(`/api/courses/${course.id}/enroll`).set(auth(user.token));
  assert.equal(res.status, 404);
  assert.equal(env.ctx.db.prepare("SELECT COUNT(*) AS n FROM enrollments WHERE course_id = ?").get(course.id)!.n, 0);

  res = await request(env.app).get("/api/courses").set(auth(admin.token));
  assert.ok(res.body.all.some((c: { id: number }) => c.id === course.id), "admins see unpublished courses");

  // Publish -> visible and enrollable.
  await request(env.app).patch(`/api/admin/courses/${course.id}`).set(auth(admin.token)).send({ published: true }).expect(200);
  res = await request(env.app).get("/api/courses").set(auth(user.token));
  assert.ok(res.body.all.some((c: { id: number }) => c.id === course.id));
  await request(env.app).post(`/api/courses/${course.id}/enroll`).set(auth(user.token)).expect(201);

  // Unpublishing later keeps access for enrolled students but hides it from the catalog.
  await request(env.app).patch(`/api/admin/courses/${course.id}`).set(auth(admin.token)).send({ published: false }).expect(200);
  res = await request(env.app).get("/api/courses").set(auth(user.token));
  assert.ok(!res.body.all.some((c: { id: number }) => c.id === course.id));
  assert.ok(res.body.enrolled.some((c: { id: number }) => c.id === course.id));
  assert.equal((await request(env.app).get(`/api/courses/${course.id}`).set(auth(user.token))).status, 200);
  assert.equal((await request(env.app).post(`/api/courses/${course.id}/enroll`).set(auth(user.token))).status, 200);
});

/* ---------------- topics ---------------- */
test("topic CRUD: create from URL or id, patch, delete, cover auto-filled", async () => {
  const { env, admin } = await setupAdmin();
  const course = await createCourse(env, admin.token);
  const t1 = await addTopic(env, admin.token, course.id, 1);
  assert.equal(t1.position, 1);
  assert.equal(t1.videoId, "vid00000001");
  assert.equal(t1.videoUrl, "https://www.youtube.com/watch?v=vid00000001");

  let res = await request(env.app)
    .post(`/api/admin/courses/${course.id}/topics`)
    .set(auth(admin.token))
    .send({ title: "Ikkinchi", videoId: "abcdefghijk" });
  assert.equal(res.status, 201);
  assert.equal(res.body.topic.position, 2);
  assert.equal(res.body.topic.summary, "");

  const card = (await request(env.app).get(`/api/admin/courses/${course.id}`).set(auth(admin.token))).body.course;
  assert.equal(card.coverUrl, "https://i.ytimg.com/vi/vid00000001/maxresdefault.jpg");
  assert.equal(card.topicCount, 2);

  // Validation
  for (const body of [
    { title: "X" },
    { title: "X", youtubeUrl: "https://evil.example.com/watch?v=abcdefghijk" },
    { title: "X", videoId: "short" },
    { title: "", videoId: "abcdefghijk" },
    { title: "X", videoId: "abcdefghijk", durationSec: -5 },
  ]) {
    res = await request(env.app).post(`/api/admin/courses/${course.id}/topics`).set(auth(admin.token)).send(body);
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  res = await request(env.app).post("/api/admin/courses/99999/topics").set(auth(admin.token)).send({ title: "X", videoId: "abcdefghijk" });
  assert.equal(res.status, 404);

  // Patch: content change drops the cached question pool.
  env.ctx.db
    .prepare("INSERT INTO quizzes (topic_id, questions_json, source, created_at) VALUES (?, '[]', 'ai', '2026-01-01')")
    .run(t1.id);
  res = await request(env.app)
    .patch(`/api/admin/topics/${t1.id}`)
    .set(auth(admin.token))
    .send({ title: "Yangi nom", youtubeUrl: "https://www.youtube.com/watch?v=zzzzzzzzzzz", durationSec: 300 });
  assert.equal(res.status, 200);
  assert.equal(res.body.topic.title, "Yangi nom");
  assert.equal(res.body.topic.videoId, "zzzzzzzzzzz");
  assert.equal(res.body.topic.durationSec, 300);
  assert.equal(env.ctx.db.prepare("SELECT COUNT(*) AS n FROM quizzes WHERE topic_id = ?").get(t1.id)!.n, 0);
  assert.equal((await request(env.app).patch(`/api/admin/topics/${t1.id}`).set(auth(admin.token)).send({})).status, 400);
  assert.equal((await request(env.app).patch("/api/admin/topics/99999").set(auth(admin.token)).send({ title: "Z" })).status, 404);

  res = await request(env.app).get(`/api/admin/courses/${course.id}/topics`).set(auth(admin.token));
  assert.deepEqual(res.body.topics.map((t: { position: number }) => t.position), [1, 2]);

  res = await request(env.app).delete(`/api/admin/topics/${t1.id}`).set(auth(admin.token));
  assert.equal(res.status, 204);
  res = await request(env.app).get(`/api/admin/courses/${course.id}/topics`).set(auth(admin.token));
  assert.equal(res.body.topics.length, 1);
});

test("topic delete is refused (409) when anyone has progress or battles on it", async () => {
  const { env, admin, user } = await setupAdmin();
  const course = await createCourse(env, admin.token);
  const a = await addTopic(env, admin.token, course.id, 1);
  const b = await addTopic(env, admin.token, course.id, 2);
  const now = "2026-03-10T06:00:00Z";
  env.ctx.db.prepare("INSERT INTO topic_progress (user_id, topic_id, best_score) VALUES (?, ?, 40)").run(user.id, a.id);
  env.ctx.db
    .prepare(
      `INSERT INTO battles (user_id, topic_id, difficulty, status, questions_json, created_at)
       VALUES (?, ?, 'easy', 'abandoned', '[]', ?)`,
    )
    .run(user.id, b.id, now);
  for (const t of [a, b]) {
    const res = await request(env.app).delete(`/api/admin/topics/${t.id}`).set(auth(admin.token));
    assert.equal(res.status, 409);
  }
  assert.equal(env.ctx.db.prepare("SELECT COUNT(*) AS n FROM topics WHERE course_id = ?").get(course.id)!.n, 2);
});

test("reorder: permutes positions atomically and validates the id set", async () => {
  const { env, admin } = await setupAdmin();
  const course = await createCourse(env, admin.token);
  const ids = [];
  for (let i = 1; i <= 4; i++) ids.push((await addTopic(env, admin.token, course.id, i)).id);

  const order = [ids[3], ids[0], ids[2], ids[1]];
  let res = await request(env.app)
    .post(`/api/admin/courses/${course.id}/topics/reorder`)
    .set(auth(admin.token))
    .send({ topicIds: order });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.topics.map((t: { id: number }) => t.id), order);
  assert.deepEqual(res.body.topics.map((t: { position: number }) => t.position), [1, 2, 3, 4]);

  const otherTopic = (env.ctx.db.prepare("SELECT id FROM topics WHERE course_id != ? LIMIT 1").get(course.id) as { id: number }).id;
  for (const topicIds of [
    [ids[0], ids[1], ids[2]], // missing one
    [ids[0], ids[0], ids[1], ids[2]], // duplicate
    [ids[0], ids[1], ids[2], otherTopic], // foreign topic
    [],
  ]) {
    res = await request(env.app).post(`/api/admin/courses/${course.id}/topics/reorder`).set(auth(admin.token)).send({ topicIds });
    assert.equal(res.status, 400, JSON.stringify(topicIds));
  }
  // Order unchanged after the rejected attempts.
  res = await request(env.app).get(`/api/admin/courses/${course.id}/topics`).set(auth(admin.token));
  assert.deepEqual(res.body.topics.map((t: { id: number }) => t.id), order);

  // The learner-facing list follows the new order.
  await request(env.app).patch(`/api/admin/courses/${course.id}`).set(auth(admin.token)).send({ published: true });
  res = await request(env.app).get(`/api/courses/${course.id}`).set(auth(admin.token));
  assert.deepEqual(res.body.topics.map((t: { id: number }) => t.id), order);
});

/* ---------------- playlist import ---------------- */
const YT_DATA = {
  metadata: { playlistMetadataRenderer: { title: "Mening playlistim" } },
  contents: {
    twoColumnBrowseResultsRenderer: {
      tabs: [
        {
          tabRenderer: {
            content: {
              sectionListRenderer: {
                contents: [
                  {
                    playlistVideoListRenderer: {
                      contents: [
                        {
                          playlistVideoRenderer: {
                            videoId: "AAAAAAAAAA1",
                            title: { runs: [{ text: "Birinchi {dars} \"intro\"" }] },
                            lengthSeconds: "357",
                          },
                        },
                        {
                          playlistVideoRenderer: {
                            videoId: "AAAAAAAAAA2",
                            title: { simpleText: "Ikkinchi dars" },
                            lengthText: { simpleText: "1:02:03" },
                          },
                        },
                        // duplicate is ignored
                        { playlistVideoRenderer: { videoId: "AAAAAAAAAA1", title: { simpleText: "dup" } } },
                        // malformed id is ignored
                        { playlistVideoRenderer: { videoId: "bad", title: { simpleText: "bad" } } },
                        {
                          lockupViewModel: {
                            contentId: "AAAAAAAAAA3",
                            contentType: "LOCKUP_CONTENT_TYPE_VIDEO",
                            metadata: { lockupMetadataViewModel: { title: { content: "Uchinchi dars" } } },
                            contentImage: { overlays: [{ badge: { text: "12:34" } }] },
                          },
                        },
                        { continuationItemRenderer: { token: "x" } },
                      ],
                    },
                  },
                ],
              },
            },
          },
        },
      ],
    },
  },
};
const PLAYLIST_HTML = `<!doctype html><html><head><script>var x = 1;</script></head><body>
<script nonce="n">var ytInitialData = ${JSON.stringify(YT_DATA)};</script><script>var ytcfg = {};</script></body></html>`;
const LIST_ID = "PLlrxD0HtieHgKcRjd5-8DT9TbwdlDO-OC";

test("parsePlaylistId accepts playlist URLs and bare ids, rejects the rest", () => {
  assert.equal(parsePlaylistId(`https://www.youtube.com/playlist?list=${LIST_ID}`), LIST_ID);
  assert.equal(parsePlaylistId(`https://youtube.com/watch?v=abcdefghijk&list=${LIST_ID}&index=2`), LIST_ID);
  assert.equal(parsePlaylistId(`https://youtu.be/abcdefghijk?list=${LIST_ID}`), LIST_ID);
  assert.equal(parsePlaylistId(`  ${LIST_ID}  `), LIST_ID);
  assert.equal(parsePlaylistId(`https://evil.example.com/playlist?list=${LIST_ID}`), null);
  assert.equal(parsePlaylistId("https://www.youtube.com/playlist?list=short"), null);
  assert.equal(parsePlaylistId("https://www.youtube.com/playlist?list=PL../../etc/passwd"), null);
  assert.equal(parsePlaylistId(`https://www.youtube.com/playlist?list=${"a".repeat(65)}`), null);
  assert.equal(parsePlaylistId(`file:///etc/passwd?list=${LIST_ID}`), null);
  assert.equal(parsePlaylistId("PL with spaces!!"), null);
});

test("parsePlaylistHtml reads ids, titles and durations from ytInitialData", () => {
  const p = parsePlaylistHtml(PLAYLIST_HTML, LIST_ID)!;
  assert.equal(p.title, "Mening playlistim");
  assert.deepEqual(p.items, [
    { videoId: "AAAAAAAAAA1", title: 'Birinchi {dars} "intro"', durationSec: 357 },
    { videoId: "AAAAAAAAAA2", title: "Ikkinchi dars", durationSec: 3723 },
    { videoId: "AAAAAAAAAA3", title: "Uchinchi dars", durationSec: 754 },
  ]);
  assert.equal(parsePlaylistHtml("<html>consent page</html>", LIST_ID), null);
});

test("import-playlist: preview via injected fetcher (no DB write), then bulk import", async () => {
  const { env, admin } = await setupAdmin();
  const course = await createCourse(env, admin.token);
  const urls: string[] = [];
  setPlaylistFetcher(env.ctx, async (url) => {
    urls.push(url);
    return PLAYLIST_HTML;
  });

  let res = await request(env.app)
    .post(`/api/admin/courses/${course.id}/import-playlist`)
    .set(auth(admin.token))
    .send({ playlistUrl: `https://www.youtube.com/playlist?list=${LIST_ID}` });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(urls, [`https://www.youtube.com/playlist?list=${LIST_ID}`]);
  assert.equal(res.body.playlist.title, "Mening playlistim");
  assert.equal(res.body.playlist.items.length, 3);
  assert.equal(res.body.playlist.items[0].alreadyInCourse, false);
  assert.equal(env.ctx.db.prepare("SELECT COUNT(*) AS n FROM topics WHERE course_id = ?").get(course.id)!.n, 0);

  // Client posts the selected items.
  const selected = res.body.playlist.items.slice(0, 2).map((it: { videoId: string; title: string; durationSec: number }) => ({
    videoId: it.videoId,
    title: it.title,
    durationSec: it.durationSec,
  }));
  res = await request(env.app).post(`/api/admin/courses/${course.id}/topics/bulk`).set(auth(admin.token)).send({ items: selected });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.created.length, 2);
  assert.deepEqual(res.body.created.map((t: { position: number }) => t.position), [1, 2]);
  assert.deepEqual(res.body.skipped, []);

  // Re-import: already-imported videos are flagged in the preview and skipped by bulk.
  res = await request(env.app)
    .post(`/api/admin/courses/${course.id}/import-playlist`)
    .set(auth(admin.token))
    .send({ playlistUrl: LIST_ID });
  assert.deepEqual(res.body.playlist.items.map((it: { alreadyInCourse: boolean }) => it.alreadyInCourse), [true, true, false]);
  res = await request(env.app)
    .post(`/api/admin/courses/${course.id}/topics/bulk`)
    .set(auth(admin.token))
    .send({ items: [{ videoId: "AAAAAAAAAA1", title: "again" }, { videoId: "AAAAAAAAAA3", title: "Uchinchi dars", durationSec: 754 }] });
  assert.equal(res.status, 201);
  assert.deepEqual(res.body.skipped, ["AAAAAAAAAA1"]);
  assert.equal(res.body.created[0].position, 3);

  res = await request(env.app)
    .post(`/api/admin/courses/${course.id}/topics/bulk`)
    .set(auth(admin.token))
    .send({ items: [{ videoId: "bad", title: "x" }] });
  assert.equal(res.status, 400);
});

test("import-playlist: bad list ids never reach the fetcher; fetch failures -> 502", async () => {
  const { env, admin } = await setupAdmin();
  const course = await createCourse(env, admin.token);
  let calls = 0;
  setPlaylistFetcher(env.ctx, async () => {
    calls++;
    throw new Error("network down");
  });
  for (const playlistUrl of [
    "https://evil.example.com/playlist?list=PLlrxD0HtieHgKcRjd5",
    "https://www.youtube.com/playlist?list=bad",
    "http://169.254.169.254/latest/meta-data?list=PLlrxD0HtieHgKcRjd5",
    "PL$(rm -rf)",
    "",
  ]) {
    const res = await request(env.app)
      .post(`/api/admin/courses/${course.id}/import-playlist`)
      .set(auth(admin.token))
      .send({ playlistUrl });
    assert.equal(res.status, 400, playlistUrl);
  }
  assert.equal(calls, 0);

  let res = await request(env.app)
    .post(`/api/admin/courses/${course.id}/import-playlist`)
    .set(auth(admin.token))
    .send({ playlistUrl: LIST_ID });
  assert.equal(res.status, 502);
  assert.equal(res.body.error.code, "PLAYLIST_FETCH_FAILED");
  assert.match(res.body.error.message, /playlist/i);
  assert.equal(calls, 1);

  setPlaylistFetcher(env.ctx, async () => "<html>no data here</html>");
  res = await request(env.app)
    .post(`/api/admin/courses/${course.id}/import-playlist`)
    .set(auth(admin.token))
    .send({ playlistUrl: LIST_ID });
  assert.equal(res.status, 502);

  res = await request(env.app)
    .post("/api/admin/courses/99999/import-playlist")
    .set(auth(admin.token))
    .send({ playlistUrl: LIST_ID });
  assert.equal(res.status, 404);
});

/* ---------------- stats ---------------- */
test("stats: counts users, active today, enrollments, battles today and coins", async () => {
  const { env, admin, user } = await setupAdmin();
  const db = env.ctx.db;
  const courseId = (db.prepare("SELECT id FROM courses WHERE slug = 'python-asoslari'").get() as { id: number }).id;
  await request(env.app).post(`/api/courses/${courseId}/enroll`).set(auth(user.token)).expect(201);
  const topicId = (db.prepare("SELECT id FROM topics WHERE course_id = ? LIMIT 1").get(courseId) as { id: number }).id;
  const today = "2026-03-10";
  db.prepare("INSERT INTO daily_activity (user_id, day, active_seconds) VALUES (?, ?, 120)").run(user.id, today);
  db.prepare("INSERT INTO daily_activity (user_id, day, active_seconds) VALUES (?, '2026-03-09', 120)").run(admin.id);
  db.prepare(
    `INSERT INTO battles (user_id, topic_id, difficulty, status, questions_json, created_at)
     VALUES (?, ?, 'easy', 'finished', '[]', ?), (?, ?, 'easy', 'finished', '[]', '2026-03-01T00:00:00Z')`,
  ).run(user.id, topicId, "2026-03-10T05:00:00Z", user.id, topicId);
  db.prepare(
    `INSERT INTO coin_transactions (user_id, amount, reason, day, created_at)
     VALUES (?, 30, 'quiz', ?, '2026-03-10T05:00:00Z'), (?, 10, 'goal', '2026-03-09', '2026-03-09T05:00:00Z')`,
  ).run(user.id, today, user.id);

  const res = await request(env.app).get("/api/admin/stats").set(auth(admin.token));
  assert.equal(res.status, 200);
  const s = res.body.stats;
  assert.equal(s.users, 2);
  assert.equal(s.activeToday, 1);
  assert.equal(s.enrollments, 1);
  assert.equal(s.battlesToday, 1);
  assert.equal(s.coinsIssued, 40);
  assert.equal(s.coinsIssuedToday, 30);
  assert.equal(s.courses, s.publishedCourses);
});

test("uniqueSlug falls back for non-latin titles", () => {
  const env = makeTestEnv();
  assert.equal(uniqueSlug(env.ctx.db, "Курс"), "kurs");
  assert.equal(uniqueSlug(env.ctx.db, "Python asoslari"), "python-asoslari-2");
});
