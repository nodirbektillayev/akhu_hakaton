import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import request from "supertest";
import { Server } from "socket.io";
import { io as ioClient } from "socket.io-client";
import type { GoogleIdentity } from "../src/context.ts";
import { signToken, verifyTokenWithExp } from "../src/middleware/auth.ts";
import { attachCommunitySocket } from "../src/modules/community/socket.ts";
import { auth, makeTestEnv, registerUser, type TestEnv } from "./helpers.ts";

const PASSWORD = "password123"; // registerUser's password

function topicsOf(env: TestEnv, courseId: number): number[] {
  return (env.ctx.db.prepare("SELECT id FROM topics WHERE course_id = ? ORDER BY position").all(courseId) as Array<{ id: number }>).map(
    (r) => r.id,
  );
}

function coursesWithTopics(env: TestEnv): number[] {
  return (
    env.ctx.db
      .prepare("SELECT c.id FROM courses c WHERE EXISTS (SELECT 1 FROM topics t WHERE t.course_id = c.id) ORDER BY c.id")
      .all() as Array<{ id: number }>
  ).map((r) => r.id);
}

function tokenVersion(env: TestEnv, userId: number): number {
  return (env.ctx.db.prepare("SELECT token_version FROM users WHERE id = ?").get(userId) as { token_version: number }).token_version;
}

/** A token signed the way the app did before token versions existed (no `tv`). */
function legacyToken(env: TestEnv, userId: number): string {
  return jwt.sign({ sub: String(userId) }, env.ctx.config.jwtSecret, { algorithm: "HS256", expiresIn: "1h" });
}

async function me(env: TestEnv, token: string): Promise<number> {
  return (await request(env.app).get("/api/auth/me").set(auth(token))).status;
}

function fakeGoogle(env: TestEnv) {
  env.ctx.config.google.clientId = "test-client.apps.googleusercontent.com";
  env.ctx.googleVerifier = async (token: string): Promise<GoogleIdentity> => {
    const [, sub, email] = token.split(":");
    return { sub, email, emailVerified: true, name: "Google User" };
  };
}

// ---------------------------------------------------------------- GET /api/profile

test("profile requires auth", async () => {
  const env = makeTestEnv();
  assert.equal((await request(env.app).get("/api/profile")).status, 401);
  assert.equal((await request(env.app).patch("/api/profile").send({ displayName: "x" })).status, 401);
  assert.equal((await request(env.app).post("/api/profile/password").send({ newPassword: "abcdefgh1" })).status, 401);
  assert.equal((await request(env.app).post("/api/profile/logout-all")).status, 401);
});

test("new user: user shape + zeroed stats", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env, "fresh_user");
  const res = await request(env.app).get("/api/profile").set(auth(u.token));
  assert.equal(res.status, 200);
  const meRes = await request(env.app).get("/api/auth/me").set(auth(u.token));
  assert.deepEqual(res.body.user, { ...meRes.body.user, hasPassword: true, googleLinked: false });
  assert.equal(res.body.user.password_hash, undefined);
  assert.equal(res.body.user.token_version, undefined);
  assert.deepEqual(res.body.stats, {
    coursesEnrolled: 0,
    coursesCompleted: 0,
    topicsCompleted: 0,
    battlesPlayed: 0,
    battlesWon: 0,
    totalActiveSeconds: 0,
    currentStreak: 0,
    longestStreak: 0,
    coins: 0,
    rank: meRes.body.user.rank,
    memberSince: env.clock.now.toISOString(),
  });
});

test("stats are computed from seeded activity", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env, "stats_user");
  const other = await registerUser(env, "stats_other");
  const db = env.ctx.db;
  const now = env.clock.now.toISOString();
  const [courseA, courseB] = coursesWithTopics(env);
  assert.ok(courseA && courseB, "seed must have two courses with topics");
  const topicsA = topicsOf(env, courseA);
  const topicsB = topicsOf(env, courseB);
  assert.ok(topicsB.length >= 2, "course B needs 2+ topics so it is not complete");

  for (const uid of [u.id, other.id]) {
    for (const c of [courseA, courseB]) {
      db.prepare("INSERT INTO enrollments (user_id, course_id, enrolled_at) VALUES (?, ?, ?)").run(uid, c, now);
    }
  }
  const progress = db.prepare("INSERT INTO topic_progress (user_id, topic_id, best_score, completed_at) VALUES (?, ?, ?, ?)");
  for (const t of topicsA) progress.run(u.id, t, 100, now); // course A: 100%
  progress.run(u.id, topicsB[0], 80, now); // course B: one topic done
  progress.run(u.id, topicsB[1], 40, null); // attempted but not completed
  progress.run(other.id, topicsB[0], 100, now); // other user's progress must not leak

  const battle = db.prepare(
    `INSERT INTO battles (user_id, topic_id, difficulty, status, questions_json, outcome, created_at)
     VALUES (?, ?, 'easy', ?, '[]', ?, ?)`,
  );
  battle.run(u.id, topicsA[0], "finished", "win", now);
  battle.run(u.id, topicsA[0], "finished", "win", now);
  battle.run(u.id, topicsA[0], "finished", "lose", now);
  battle.run(u.id, topicsA[0], "finished", "draw", now);
  battle.run(u.id, topicsA[0], "abandoned", null, now); // not counted
  battle.run(u.id, topicsA[0], "active", null, now); // not counted
  battle.run(other.id, topicsA[0], "finished", "win", now);

  const activity = db.prepare("INSERT INTO daily_activity (user_id, day, active_seconds) VALUES (?, ?, ?)");
  activity.run(u.id, "2026-03-08", 600);
  activity.run(u.id, "2026-03-09", 1200);
  activity.run(u.id, "2026-03-10", 45);
  activity.run(other.id, "2026-03-10", 9999);

  // Goal last reached yesterday (Tashkent): the streak is still alive today.
  db.prepare("UPDATE users SET coins = 150, current_streak = 3, longest_streak = 5, last_streak_day = '2026-03-09' WHERE id = ?").run(
    u.id,
  );

  const res = await request(env.app).get("/api/profile").set(auth(u.token));
  assert.equal(res.status, 200);
  const s = res.body.stats;
  assert.equal(s.coursesEnrolled, 2);
  assert.equal(s.coursesCompleted, 1);
  assert.equal(s.topicsCompleted, topicsA.length + 1);
  assert.equal(s.battlesPlayed, 4);
  assert.equal(s.battlesWon, 2);
  assert.equal(s.totalActiveSeconds, 1845);
  assert.equal(s.currentStreak, 3);
  assert.equal(s.longestStreak, 5);
  assert.equal(s.coins, 150);
  assert.equal(s.rank.key, "silver");
  assert.equal(res.body.user.coins, 150);

  // Two days without reaching the goal: the stored streak is broken.
  db.prepare("UPDATE users SET last_streak_day = '2026-03-07' WHERE id = ?").run(u.id);
  const later = await request(env.app).get("/api/profile").set(auth(u.token));
  assert.equal(later.body.stats.currentStreak, 0);
  assert.equal(later.body.stats.longestStreak, 5);
});

// ---------------------------------------------------------------- PATCH /api/profile

test("display name: trimmed, 1-64 chars, reflected in /auth/me", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env, "rename_me");
  const ok = await request(env.app).patch("/api/profile").set(auth(u.token)).send({ displayName: "  Ali Valiyev  " });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.displayName, "Ali Valiyev");
  assert.equal(ok.body.user.hasPassword, true);
  const meRes = await request(env.app).get("/api/auth/me").set(auth(u.token));
  assert.equal(meRes.body.user.displayName, "Ali Valiyev");

  for (const displayName of ["", "   ", "x".repeat(65), 42, null]) {
    const bad = await request(env.app).patch("/api/profile").set(auth(u.token)).send({ displayName });
    assert.equal(bad.status, 400, JSON.stringify(displayName));
    assert.equal(bad.body.error.code, "BAD_REQUEST");
    assert.ok(bad.body.error.details.some((d: { path: string }) => d.path === "displayName"));
  }
  const max = await request(env.app).patch("/api/profile").set(auth(u.token)).send({ displayName: "ы".repeat(64) });
  assert.equal(max.status, 200);
});

// ---------------------------------------------------------------- password

test("password change requires the correct current password; never answers 401", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env, "pw_user");
  const missing = await request(env.app).post("/api/profile/password").set(auth(u.token)).send({ newPassword: "newpassword1" });
  assert.equal(missing.status, 400);
  assert.ok(missing.body.error.details.some((d: { path: string }) => d.path === "currentPassword"));

  const wrong = await request(env.app)
    .post("/api/profile/password")
    .set(auth(u.token))
    .send({ currentPassword: "not-the-password", newPassword: "newpassword1" });
  assert.equal(wrong.status, 400); // 401 would make the frontend log the user out
  assert.equal(wrong.body.error.code, "INVALID_PASSWORD");
  assert.equal(tokenVersion(env, u.id), 0);

  for (const newPassword of ["short", "ы".repeat(37)]) {
    const bad = await request(env.app)
      .post("/api/profile/password")
      .set(auth(u.token))
      .send({ currentPassword: PASSWORD, newPassword });
    assert.equal(bad.status, 400);
    assert.ok(bad.body.error.details.some((d: { path: string }) => d.path === "newPassword"));
  }

  const ok = await request(env.app)
    .post("/api/profile/password")
    .set(auth(u.token))
    .send({ currentPassword: PASSWORD, newPassword: "ы".repeat(36) });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.token);
  assert.equal(ok.body.user.id, u.id);

  const oldLogin = await request(env.app).post("/api/auth/login").send({ login: "pw_user", password: PASSWORD });
  assert.equal(oldLogin.status, 401);
  const newLogin = await request(env.app).post("/api/auth/login").send({ login: "pw_user", password: "ы".repeat(36) });
  assert.equal(newLogin.status, 200);
});

test("password change logs out other devices; the returned token keeps working", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env, "pw_devices");
  const otherDevice = (await request(env.app).post("/api/auth/login").send({ login: "pw_devices", password: PASSWORD })).body
    .token as string;
  assert.equal(await me(env, otherDevice), 200);

  const res = await request(env.app)
    .post("/api/profile/password")
    .set(auth(u.token))
    .send({ currentPassword: PASSWORD, newPassword: "brand-new-pass" });
  assert.equal(res.status, 200);
  assert.equal(tokenVersion(env, u.id), 1);
  assert.equal(await me(env, u.token), 401);
  assert.equal(await me(env, otherDevice), 401);
  assert.equal(await me(env, res.body.token), 200);
  assert.equal((await request(env.app).get("/api/profile").set(auth(res.body.token))).status, 200);
});

test("Google-only user can set a password without currentPassword, then log in with it", async () => {
  const env = makeTestEnv();
  fakeGoogle(env);
  const g = await request(env.app).post("/api/auth/google").send({ credential: "tok:g-77:gonly@gmail.com".padEnd(24, "_") });
  assert.equal(g.status, 200);
  const before = await request(env.app).get("/api/profile").set(auth(g.body.token));
  assert.equal(before.body.user.hasPassword, false);
  assert.equal(before.body.user.googleLinked, true);

  const set = await request(env.app)
    .post("/api/profile/password")
    .set(auth(g.body.token))
    .send({ currentPassword: "", newPassword: "my-first-password" });
  assert.equal(set.status, 200);
  assert.equal(set.body.user.hasPassword, true);
  assert.equal(set.body.user.googleLinked, true);
  assert.equal(await me(env, g.body.token), 401);
  assert.equal(await me(env, set.body.token), 200);

  const login = await request(env.app).post("/api/auth/login").send({ login: "gonly@gmail.com", password: "my-first-password" });
  assert.equal(login.status, 200);
  // Google sign-in still works and issues a token with the current version.
  const again = await request(env.app).post("/api/auth/google").send({ credential: "tok:g-77:gonly@gmail.com".padEnd(24, "_") });
  assert.equal(await me(env, again.body.token), 200);

  // Now that a password exists, changing it requires the current one.
  const noCurrent = await request(env.app).post("/api/profile/password").set(auth(set.body.token)).send({ newPassword: "another-pass1" });
  assert.equal(noCurrent.status, 400);
});

// ---------------------------------------------------------------- logout-all + token versions

test("logout-all revokes every existing token and returns a working one", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env, "many_devices");
  const other = await registerUser(env, "bystander_2");
  const second = (await request(env.app).post("/api/auth/login").send({ login: "many_devices", password: PASSWORD })).body
    .token as string;

  const res = await request(env.app).post("/api/profile/logout-all").set(auth(u.token));
  assert.equal(res.status, 200);
  assert.equal(res.body.user.id, u.id);
  assert.equal(await me(env, u.token), 401);
  assert.equal(await me(env, second), 401);
  assert.equal(await me(env, res.body.token), 200);
  // Other users are unaffected.
  assert.equal(await me(env, other.token), 200);
  // Logging in again gives a token with the new version.
  const fresh = await request(env.app).post("/api/auth/login").send({ login: "many_devices", password: PASSWORD });
  assert.equal(await me(env, fresh.body.token), 200);

  // A second logout-all revokes the token returned by the first one.
  const res2 = await request(env.app).post("/api/profile/logout-all").set(auth(res.body.token));
  assert.equal(res2.status, 200);
  assert.equal(tokenVersion(env, u.id), 2);
  assert.equal(await me(env, res.body.token), 401);
  assert.equal(await me(env, res2.body.token), 200);
});

test("tokens without tv are accepted while token_version = 0, rejected after a bump", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env, "legacy_tok");
  const legacy = legacyToken(env, u.id);
  assert.equal(await me(env, legacy), 200);
  assert.equal(verifyTokenWithExp(env.ctx, legacy)?.user.id, u.id);

  const decoded = jwt.decode(u.token) as jwt.JwtPayload;
  assert.equal(decoded.tv, 0);
  // signToken without an explicit version reads the current one.
  env.ctx.db.prepare("UPDATE users SET token_version = 4 WHERE id = ?").run(u.id);
  assert.equal((jwt.decode(signToken(env.ctx, u.id)) as jwt.JwtPayload).tv, 4);
  assert.equal(await me(env, legacy), 401);
  assert.equal(await me(env, u.token), 401);
  assert.equal(await me(env, signToken(env.ctx, u.id)), 200);

  // A malformed tv is rejected outright.
  const weird = jwt.sign({ sub: String(u.id), tv: "4" }, env.ctx.config.jwtSecret, { algorithm: "HS256" });
  assert.equal(verifyTokenWithExp(env.ctx, weird), null);
});

test("Socket.IO handshake uses the same token-version check", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env, "sock_user");
  const httpServer = createServer(env.app);
  const io = new Server(httpServer);
  const detach = attachCommunitySocket(io, env.ctx);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = httpServer.address() as AddressInfo;
  const clients: Array<ReturnType<typeof ioClient>> = [];
  const connect = (token: string) =>
    new Promise<string>((resolve) => {
      const c = ioClient(`http://127.0.0.1:${port}`, { auth: { token }, transports: ["websocket"], reconnection: false, forceNew: true });
      clients.push(c);
      c.once("connect", () => resolve("ok"));
      c.once("connect_error", (err) => resolve(err.message));
    });
  try {
    assert.equal(await connect(u.token), "ok");
    assert.equal(await connect(legacyToken(env, u.id)), "ok");
    const res = await request(env.app).post("/api/profile/logout-all").set(auth(u.token));
    assert.equal(await connect(u.token), "unauthorized");
    assert.equal(await connect(legacyToken(env, u.id)), "unauthorized");
    assert.equal(await connect(res.body.token), "ok");
  } finally {
    for (const c of clients) c.disconnect();
    detach();
    await new Promise<void>((resolve) => io.close(() => resolve()));
    httpServer.closeAllConnections();
  }
});

test("logout-all disconnects already-open sockets that use an older token", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env, "sock_live");
  const other = await registerUser(env, "sock_other");
  const httpServer = createServer(env.app);
  const io = new Server(httpServer);
  const detach = attachCommunitySocket(io, env.ctx);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = httpServer.address() as AddressInfo;
  const clients: Array<ReturnType<typeof ioClient>> = [];
  const open = (token: string) =>
    new Promise<ReturnType<typeof ioClient>>((resolve, reject) => {
      const c = ioClient(`http://127.0.0.1:${port}`, { auth: { token }, transports: ["websocket"], reconnection: false, forceNew: true });
      clients.push(c);
      c.once("connect", () => resolve(c));
      c.once("connect_error", reject);
    });
  try {
    const mine = await open(u.token);
    const theirs = await open(other.token);
    const revoked = new Promise<boolean>((resolve) => mine.once("auth:revoked", () => resolve(true)));
    const dropped = new Promise<string>((resolve) => mine.once("disconnect", (reason) => resolve(reason)));
    const res = await request(env.app).post("/api/profile/logout-all").set(auth(u.token));
    assert.equal(res.status, 200);
    assert.equal(await revoked, true);
    assert.equal(await dropped, "io server disconnect");
    // A socket opened with the new token survives; other users are untouched.
    const fresh = await open(res.body.token);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(fresh.connected, true);
    assert.equal(theirs.connected, true);
  } finally {
    for (const c of clients) c.disconnect();
    detach();
    await new Promise<void>((resolve) => io.close(() => resolve()));
    httpServer.closeAllConnections();
  }
});

// ---------------------------------------------------------------- rate limits

test("password changes are rate-limited per user", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env, "rl_user");
  const other = await registerUser(env, "rl_other");
  env.ctx.config.rateLimitEnabled = true;
  const attempt = (token: string, currentPassword = "wrong-password") =>
    request(env.app).post("/api/profile/password").set(auth(token)).send({ currentPassword, newPassword: "newpassword1" });

  for (let i = 0; i < 5; i++) assert.equal((await attempt(u.token)).status, 400);
  const blocked = await attempt(u.token, PASSWORD);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error.code, "RATE_LIMITED");
  // Password unchanged, session still valid.
  assert.equal(await me(env, u.token), 200);
  // Other users have their own budget.
  assert.equal((await attempt(other.token, PASSWORD)).status, 200);

  // The window slides: after 15 minutes the user may try again.
  env.clock.now = new Date(env.clock.now.getTime() + 15 * 60_000 + 1000);
  const later = await attempt(u.token, PASSWORD);
  assert.equal(later.status, 200);
});
