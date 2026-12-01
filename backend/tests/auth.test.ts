import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { readFileSync } from "node:fs";
import { createApp } from "../src/app.ts";
import { EXAMPLE_JWT_SECRET, loadConfig, parseTrustProxy } from "../src/config.ts";
import { auth, makeTestEnv, registerUser } from "./helpers.ts";

test("register -> login -> me", async () => {
  const env = makeTestEnv();
  const reg = await request(env.app)
    .post("/api/auth/register")
    .send({ username: "ali_01", email: "Ali@Test.uz", password: "password123", displayName: "Ali" });
  assert.equal(reg.status, 201);
  assert.ok(reg.body.token);
  assert.equal(reg.body.user.email, "ali@test.uz");
  assert.equal(reg.body.user.rank.key, "bronze");
  assert.equal(reg.body.user.password_hash, undefined);

  const login = await request(env.app).post("/api/auth/login").send({ login: "ALI_01", password: "password123" });
  assert.equal(login.status, 200);

  const me = await request(env.app).get("/api/auth/me").set(auth(login.body.token));
  assert.equal(me.status, 200);
  assert.equal(me.body.user.username, "ali_01");
});

test("duplicate username/email is rejected", async () => {
  const env = makeTestEnv();
  await registerUser(env, "dup_user");
  const res = await request(env.app)
    .post("/api/auth/register")
    .send({ username: "DUP_USER", email: "other@test.uz", password: "password123", displayName: "x" });
  assert.equal(res.status, 409);
});

test("wrong password and bad token are 401", async () => {
  const env = makeTestEnv();
  await registerUser(env, "bob_1");
  const bad = await request(env.app).post("/api/auth/login").send({ login: "bob_1", password: "nope-nope" });
  assert.equal(bad.status, 401);
  const unknown = await request(env.app).post("/api/auth/login").send({ login: "ghost", password: "whatever1" });
  assert.equal(unknown.status, 401);
  const me = await request(env.app).get("/api/auth/me").set(auth("garbage"));
  assert.equal(me.status, 401);
});

test("validation errors are 400 with details", async () => {
  const env = makeTestEnv();
  const res = await request(env.app)
    .post("/api/auth/register")
    .send({ username: "a", email: "not-an-email", password: "short", displayName: "" });
  assert.equal(res.status, 400);
  assert.ok(Array.isArray(res.body.error.details));
});

test("malformed JSON is 400, unknown route is 404", async () => {
  const env = makeTestEnv();
  const res = await request(env.app)
    .post("/api/auth/login")
    .set("Content-Type", "application/json")
    .send("{bad json");
  assert.equal(res.status, 400);
  const nf = await request(env.app).get("/api/nope");
  assert.equal(nf.status, 404);
});

// ---------------------------------------------------------------- review fixes

test("register race: concurrent duplicate registrations get 409, never 500", async () => {
  const env = makeTestEnv();
  const body = { username: "dup_race", email: "dup_race@test.uz", password: "password123", displayName: "D" };
  const results = await Promise.all([1, 2, 3].map(() => request(env.app).post("/api/auth/register").send(body)));
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 409, 409]);
  for (const r of results.filter((r) => r.status === 409)) assert.equal(r.body.error.code, "CONFLICT");
});

test("passwords longer than 72 UTF-8 bytes are rejected (bcrypt truncation)", async () => {
  const env = makeTestEnv();
  const tooLong = "ы".repeat(37); // 37 chars, 74 bytes
  const res = await request(env.app)
    .post("/api/auth/register")
    .send({ username: "long_pw", email: "long_pw@test.uz", password: tooLong, displayName: "L" });
  assert.equal(res.status, 400);
  assert.ok(
    res.body.error.details.some((d: { path: string; message: string }) => d.path === "password" && /72 bayt/.test(d.message)),
  );
  const ok = await request(env.app)
    .post("/api/auth/register")
    .send({ username: "long_pw", email: "long_pw@test.uz", password: "ы".repeat(36), displayName: "L" });
  assert.equal(ok.status, 201);
});

test("X-Forwarded-For is ignored by default: spoofed IPs can't bypass the login limiter", async (t) => {
  t.mock.method(console, "error", () => {}); // express-rate-limit warns about the unexpected header
  const env = makeTestEnv();
  assert.equal(env.ctx.config.trustProxy, false);
  env.ctx.config.rateLimitEnabled = true;
  const app = createApp(env.ctx);
  const statuses: number[] = [];
  for (let i = 0; i < 22; i++) {
    // different (unknown) logins, so only the per-IP limiter can trigger
    const res = await request(app)
      .post("/api/auth/login")
      .set("X-Forwarded-For", `10.0.${i}.7`)
      .send({ login: `ghost${i}`, password: "wrong-password" });
    statuses.push(res.status);
  }
  assert.deepEqual(statuses.slice(0, 20), Array(20).fill(401));
  assert.deepEqual(statuses.slice(20), [429, 429]);
});

test("per-account login limiter: 10 failed attempts per login, across IPs, case-insensitive", async () => {
  const env = makeTestEnv();
  await registerUser(env, "victim");
  await registerUser(env, "bystander");
  env.ctx.config.rateLimitEnabled = true;
  env.ctx.config.trustProxy = 1; // behind a proxy: every attempt comes from a different client IP
  const app = createApp(env.ctx);
  const attempt = (i: number, login: string, password: string) =>
    request(app).post("/api/auth/login").set("X-Forwarded-For", `10.1.${i}.1`).send({ login, password });

  // successful logins are not counted
  for (let i = 0; i < 12; i++) assert.equal((await attempt(i, "victim", "password123")).status, 200);

  for (let i = 0; i < 10; i++) {
    const res = await attempt(100 + i, i % 2 ? "VICTIM" : " victim ", "wrong-password");
    assert.equal(res.status, 401);
  }
  const blocked = await attempt(200, "Victim", "wrong-password");
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error.code, "RATE_LIMITED");
  // even the right password is refused while the account is locked
  assert.equal((await attempt(201, "victim", "password123")).status, 429);
  // other accounts are unaffected
  assert.equal((await attempt(202, "bystander", "password123")).status, 200);
});

test("TRUST_PROXY parsing", () => {
  assert.equal(parseTrustProxy(undefined), false);
  assert.equal(parseTrustProxy(""), false);
  assert.equal(parseTrustProxy("0"), false);
  assert.equal(parseTrustProxy("false"), false);
  assert.equal(parseTrustProxy("1"), 1);
  assert.equal(parseTrustProxy(" 2 "), 2);
  assert.throws(() => parseTrustProxy("true"), /TRUST_PROXY/);
  assert.throws(() => parseTrustProxy("abc"), /TRUST_PROXY/);
});

test("production refuses placeholder or short JWT secrets", (t) => {
  const saved = { NODE_ENV: process.env.NODE_ENV, JWT_SECRET: process.env.JWT_SECRET };
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  process.env.NODE_ENV = "production";
  for (const secret of [EXAMPLE_JWT_SECRET, "my-secret-change-me-please-0123456789abcdef", "CHANGE-ME".padEnd(40, "x"), "short", ""]) {
    process.env.JWT_SECRET = secret;
    assert.throws(() => loadConfig(), /JWT_SECRET/, secret);
  }
  process.env.JWT_SECRET = "a".repeat(64);
  assert.equal(loadConfig().jwtSecret, "a".repeat(64));
  // development still falls back to an ephemeral secret
  process.env.NODE_ENV = "development";
  process.env.JWT_SECRET = "";
  assert.equal(loadConfig().jwtSecret.length, 96);
  // .env.example no longer ships a usable-looking secret
  const example = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
  assert.match(example, /^JWT_SECRET=$/m);
  assert.match(example, /^TRUST_PROXY=/m);
});
