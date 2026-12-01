// End-to-end smoke test against a RUNNING server: node scripts/smoke.ts [baseUrl]
import assert from "node:assert/strict";
import { io } from "socket.io-client";

const BASE = process.argv[2] ?? "http://localhost:4000";
const API = `${BASE}/api`;

async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

function step(name: string) {
  console.log(`✔ ${name}`);
}

const suffix = Date.now().toString(36);
const reg = await call("POST", "/auth/register", undefined, {
  username: `smoke_${suffix}`,
  email: `smoke_${suffix}@test.uz`,
  password: "password123",
  displayName: "Smoke Test",
});
assert.equal(reg.status, 201, JSON.stringify(reg.body));
const token: string = reg.body.token;
step("register");

const courses = await call("GET", "/courses", token);
assert.equal(courses.status, 200);
assert.ok(courses.body.all.length > 0);
const course = courses.body.all[0];
step(`courses list (${courses.body.all.length} ta)`);

assert.equal((await call("POST", `/courses/${course.id}/enroll`, token)).status, 201);
const after = await call("GET", "/courses", token);
assert.equal(after.body.enrolled[0].id, course.id);
step("enroll -> appears in enrolled");

const detail = await call("GET", `/courses/${course.id}`, token);
const topic = detail.body.topics[0];
const topicRes = await call("GET", `/courses/${course.id}/topics/${topic.id}`, token);
assert.equal(topicRes.status, 200);
assert.ok(topicRes.body.videoUrl && topicRes.body.summary);
step("topic: video + summary");

// The legacy quiz endpoints are gone: progress and coins only come from the battle.
const legacyQuiz = await call("GET", `/topics/${topic.id}/quiz`, token);
assert.equal(legacyQuiz.status, 404, JSON.stringify(legacyQuiz.body));
const legacySubmit = await call("POST", `/topics/${topic.id}/quiz/submit`, token, { answers: [0, 0, 0] });
assert.equal(legacySubmit.status, 404, JSON.stringify(legacySubmit.body));
step("eski /quiz yo'llari yo'q (404)");

// Battle gate: the video must be watched (60% of its duration after first opening it).
const early = await call("POST", `/topics/${topic.id}/battles`, token, { difficulty: "easy" });
assert.equal(early.status, 403, JSON.stringify(early.body));
assert.equal(early.body.error.code, "VIDEO_NOT_WATCHED");
const watched = await call("POST", `/topics/${topic.id}/watched`, token);
assert.equal(watched.status, 409, JSON.stringify(watched.body));
assert.equal(watched.body.error.code, "VIDEO_TOO_EARLY");
assert.ok(watched.body.error.details.secondsRemaining > 0);
step(`battle: video ko'rilmaguncha yopiq (${watched.body.error.details.secondsRemaining} s qoldi)`);

const hb1 = await call("POST", "/activity/heartbeat", token);
assert.equal(hb1.status, 200);
assert.equal(hb1.body.creditedSeconds, 0);
step("heartbeat (server-side timer)");

const dash = await call("GET", "/dashboard", token);
assert.equal(dash.status, 200);
assert.equal(dash.body.weeklyStats.days.length, 7);
assert.equal(dash.body.enrolledCourses[0].progressPercent, 0);
step(`dashboard: ${dash.body.user.coins} coin, rank=${dash.body.user.rank.name}, streak=${dash.body.streak.current}`);

const lb = await call("GET", "/leaderboard?limit=5", token);
assert.equal(lb.status, 200);
assert.ok(!JSON.stringify(lb.body).includes("@"), "leaderboard leaks emails");
step(`leaderboard (mening o'rnim: ${lb.body.me.position})`);

const channels = await call("GET", `/courses/${course.id}/channels`, token);
assert.equal(channels.status, 200);
const channelId = channels.body.channels[0].id;

const socket = io(BASE, { auth: { token }, transports: ["websocket"] });
await new Promise<void>((resolve, reject) => {
  socket.on("connect", () => resolve());
  socket.on("connect_error", reject);
});
const joined = await socket.emitWithAck("channel:join", { channelId });
assert.equal(joined.ok, true, JSON.stringify(joined));
const received = new Promise<{ message: { body: string } }>((resolve) => socket.once("message:new", resolve));
const posted = await call("POST", `/channels/${channelId}/messages`, token, { body: "Salom, hammaga!" });
assert.equal(posted.status, 201);
const evt = await received;
assert.equal((evt.message ?? evt as unknown as { body: string }).body, "Salom, hammaga!");
socket.close();
step("community: REST post -> real-time socket delivery");

const anon = io(BASE, { auth: { token: "bad" }, transports: ["websocket"] });
const rejected = await new Promise<boolean>((resolve) => {
  anon.on("connect", () => resolve(false));
  anon.on("connect_error", () => resolve(true));
});
anon.close();
assert.ok(rejected, "unauthenticated socket connected");
step("socket rejects bad token");

console.log("\nSMOKE TEST: hammasi o'tdi");
process.exit(0);
