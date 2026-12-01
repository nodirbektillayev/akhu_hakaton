import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { openDb } from "../src/db/index.ts";
import { seedCourses, seedIfEmpty } from "../src/db/seed.ts";
import { AI_AGENTS_COURSE, seedAiAgentsCourse } from "../src/db/seed-ai-agents.ts";
import { sanitizeQuestions } from "../src/modules/quiz/ai.ts";
import { youtubeVideoId } from "../src/modules/courses/service.ts";
import { advance, auth, makeTestEnv, registerUser, type TestEnv } from "./helpers.ts";

const EXPECTED = [
  ["3zgm60bXmQk", "What are AI agents?", 357],
  ["ODwF-EZo_O8", "Which AI agent framework to use", 501],
  ["m9lM8qqoOEA", "How to design good AI agents", 324],
  ["WcjAARvdL7I", "What Is agentic RAG?", 438],
  ["vieRiPRx-gI", "What Is the Agent Tool Use Design Pattern?", 375],
  ["l4TP6IyJxmQ", "How to deploy AI agents into production", 355],
  ["F5zqRV7gEag", "Context engineering for AI agents", 1008],
  ["X-Dh9R3Opn8", "Using Agentic Protocols (MCP, A2A, and NLWeb)", 909],
  ["iZKkMEGBCUQ", "How to build effective AI agents", 355],
  ["V6HpE9hZEx0", "How to use a multi-AI agent system", 424],
  ["kPfJ2BrBCMY", "What Is the AI Agent Planning Design Pattern?", 329],
  ["QrYbHesIxpw", "AI Agent Memory: Building Self-Improving Agents", 801],
  ["His9R6gw6Ec", "How can AI agents improve?", 433],
  ["zr_DuUzFEd4", "Building Computer Use Agents (CUA)", 1000],
] as const;

const wordCount = (s: string) => s.trim().split(/\s+/).length;

function aiCourseEnv(): { env: TestEnv; courseId: number; topicIds: number[] } {
  const env = makeTestEnv();
  const courseId = seedAiAgentsCourse(env.ctx.db, env.clock.now);
  const topicIds = (
    env.ctx.db.prepare("SELECT id FROM topics WHERE course_id = ? ORDER BY position").all(courseId) as Array<{
      id: number;
    }>
  ).map((r) => r.id);
  return { env, courseId, topicIds };
}

test("AI Agents course data: 14 lessons in playlist order, without the full-course video", () => {
  assert.equal(AI_AGENTS_COURSE.slug, "ai-agents-for-beginners");
  assert.equal(AI_AGENTS_COURSE.title, "AI Agents for Beginners");
  assert.equal(AI_AGENTS_COURSE.level, "beginner");
  assert.ok(wordCount(AI_AGENTS_COURSE.description) >= 20);
  assert.deepEqual(
    AI_AGENTS_COURSE.topics.map((t) => [t.videoId, t.title, t.durationSec]),
    EXPECTED.map((e) => [...e]),
  );
  // The 1:04:28 full course is not part of the course.
  assert.ok(AI_AGENTS_COURSE.topics.every((t) => t.durationSec < 3868));
});

test("AI Agents course data: English summaries and valid fallback quizzes for every lesson", () => {
  for (const t of AI_AGENTS_COURSE.topics) {
    const words = wordCount(t.summary);
    assert.ok(words >= 90 && words <= 150, `${t.title}: summary has ${words} words`);
    assert.ok(t.fallbackQuiz.length >= 7, `${t.title}: needs >= 7 questions`);
    // Survives the same sanitizer the quiz/battle pool goes through, without losing questions.
    assert.equal(sanitizeQuestions(structuredClone(t.fallbackQuiz)).length, t.fallbackQuiz.length);
    for (const q of t.fallbackQuiz) {
      assert.equal(q.options.length, 4, q.question);
      assert.equal(new Set(q.options).size, 4, `duplicate options: ${q.question}`);
      assert.ok(Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex <= 3);
      assert.ok(q.explanation.trim().length > 0, `missing explanation: ${q.question}`);
      assert.match(q.question, /\?$/, `question should end with "?": ${q.question}`);
    }
    // Answers are not always in the same slot.
    assert.ok(new Set(t.fallbackQuiz.map((q) => q.correctIndex)).size >= 3, t.title);
  }
});

test("seedAiAgentsCourse inserts course, 14 ordered topics with YouTube URLs and two channels", () => {
  const db = openDb(":memory:");
  const courseId = seedAiAgentsCourse(db, new Date("2026-03-10T06:00:00Z"));
  const course = db.prepare("SELECT slug, title, level FROM courses WHERE id = ?").get(courseId);
  assert.deepEqual({ ...course }, { slug: "ai-agents-for-beginners", title: "AI Agents for Beginners", level: "beginner" });

  const topics = db
    .prepare(
      "SELECT position, title, video_url, duration_sec, summary, fallback_quiz_json FROM topics WHERE course_id = ? ORDER BY position",
    )
    .all(courseId) as Array<{
    position: number;
    title: string;
    video_url: string;
    duration_sec: number;
    summary: string;
    fallback_quiz_json: string;
  }>;
  assert.equal(topics.length, 14);
  topics.forEach((t, i) => {
    assert.equal(t.position, i + 1);
    assert.equal(t.title, EXPECTED[i][1]);
    assert.equal(t.video_url, `https://www.youtube.com/watch?v=${EXPECTED[i][0]}`);
    assert.equal(t.duration_sec, EXPECTED[i][2]);
    assert.ok(t.summary.length > 0);
    assert.ok((JSON.parse(t.fallback_quiz_json) as unknown[]).length >= 7);
  });

  const channels = db.prepare("SELECT name FROM channels WHERE course_id = ? ORDER BY position").all(courseId) as Array<{
    name: string;
  }>;
  assert.deepEqual(
    channels.map((c) => c.name),
    ["General", "Q&A"],
  );
});

test("seedIfEmpty seeds only the AI Agents course, once", () => {
  const db = openDb(":memory:");
  const now = new Date("2026-03-10T06:00:00Z");
  seedIfEmpty(db, now);
  seedIfEmpty(db, now);
  const slugs = (db.prepare("SELECT slug FROM courses").all() as Array<{ slug: string }>).map((r) => r.slug);
  assert.deepEqual(slugs, ["ai-agents-for-beginners"]);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM topics").get() as { n: number }).n, 14);

  // An existing database (e.g. with the old demo courses) gets the course added, nothing removed.
  const old = openDb(":memory:");
  seedCourses(old, now);
  seedIfEmpty(old, now);
  const count = (old.prepare("SELECT COUNT(*) AS n FROM courses").get() as { n: number }).n;
  assert.equal(count, 4);
});

test("youtubeVideoId parses common YouTube URL forms", () => {
  assert.equal(youtubeVideoId("https://www.youtube.com/watch?v=3zgm60bXmQk"), "3zgm60bXmQk");
  assert.equal(youtubeVideoId("https://www.youtube.com/watch?v=ODwF-EZo_O8&list=PLx&index=2"), "ODwF-EZo_O8");
  assert.equal(youtubeVideoId("https://youtu.be/zr_DuUzFEd4?t=10"), "zr_DuUzFEd4");
  assert.equal(youtubeVideoId("https://www.youtube.com/embed/X-Dh9R3Opn8"), "X-Dh9R3Opn8");
  assert.equal(youtubeVideoId("https://m.youtube.com/watch?v=His9R6gw6Ec"), "His9R6gw6Ec");
  assert.equal(youtubeVideoId("https://videos.example.com/python/01-variables.mp4"), null);
  assert.equal(youtubeVideoId("https://www.youtube.com/watch?v=bad"), null);
  assert.equal(youtubeVideoId("https://evil.example/watch?v=3zgm60bXmQk"), null);
  assert.equal(youtubeVideoId("not a url"), null);
});

test("course card and topic detail expose the new fields", async () => {
  const { env, courseId, topicIds } = aiCourseEnv();
  const { token, id: userId } = await registerUser(env);

  const list = await request(env.app).get("/api/courses").set(auth(token)).expect(200);
  const card = list.body.all.find((c: { id: number }) => c.id === courseId);
  assert.equal(card.topicCount, 14);
  assert.equal(
    card.totalDurationSec,
    EXPECTED.reduce((s, e) => s + e[2], 0),
  );

  await request(env.app).post(`/api/courses/${courseId}/enroll`).set(auth(token)).expect(201);
  const firstOpen = env.clock.now.toISOString();
  const res = await request(env.app).get(`/api/courses/${courseId}/topics/${topicIds[0]}`).set(auth(token)).expect(200);
  assert.equal(res.body.title, "What are AI agents?");
  assert.equal(res.body.videoUrl, "https://www.youtube.com/watch?v=3zgm60bXmQk");
  assert.equal(res.body.videoId, "3zgm60bXmQk");
  assert.equal(res.body.durationSec, 357);
  assert.equal(res.body.videoWatched, false);
  assert.deepEqual(res.body.battle, { unlocked: false, wins: 0, bestOutcome: null });
  assert.equal(res.body.prevTopicId, null);
  assert.equal(res.body.nextTopicId, topicIds[1]);

  // first_opened_at is recorded once and not moved by later visits.
  const opened = () =>
    (
      env.ctx.db.prepare("SELECT first_opened_at FROM topic_views WHERE user_id = ? AND topic_id = ?").get(
        userId,
        topicIds[0],
      ) as { first_opened_at: string } | undefined
    )?.first_opened_at;
  assert.equal(opened(), firstOpen);
  advance(env, 120);
  await request(env.app).get(`/api/courses/${courseId}/topics/${topicIds[0]}`).set(auth(token)).expect(200);
  assert.equal(opened(), firstOpen);

  // Not recorded for a 403/404 request.
  await request(env.app).get(`/api/courses/${courseId}/topics/999999`).set(auth(token)).expect(404);
  assert.equal(
    (env.ctx.db.prepare("SELECT COUNT(*) AS n FROM topic_views WHERE user_id = ?").get(userId) as { n: number }).n,
    1,
  );

  // Non-YouTube (demo) videos give videoId null.
  const python = (env.ctx.db.prepare("SELECT id FROM courses WHERE slug = 'python-asoslari'").get() as { id: number }).id;
  const pyTopic = (env.ctx.db.prepare("SELECT id FROM topics WHERE course_id = ? ORDER BY position").get(python) as {
    id: number;
  }).id;
  await request(env.app).post(`/api/courses/${python}/enroll`).set(auth(token)).expect(201);
  const py = await request(env.app).get(`/api/courses/${python}/topics/${pyTopic}`).set(auth(token)).expect(200);
  assert.equal(py.body.videoId, null);
});
