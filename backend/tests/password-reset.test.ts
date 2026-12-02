import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import request from "supertest";
import type { GoogleIdentity, MailMessage } from "../src/context.ts";
import { FORGOT_PASSWORD_MESSAGE } from "../src/modules/auth/password-reset.ts";
import { advance, auth, makeTestEnv, registerUser, type TestEnv } from "./helpers.ts";

const PASSWORD = "password123"; // registerUser's password

/** Install a fake mailer that records every message. */
function fakeMailer(env: TestEnv): MailMessage[] {
  const outbox: MailMessage[] = [];
  env.ctx.mailer = async (msg) => {
    outbox.push(msg);
  };
  return outbox;
}

/** The raw token from the link in a reset email. */
function tokenFrom(msg: MailMessage): string {
  const m = /\/reset-password\?token=([A-Za-z0-9_\-%]+)/.exec(msg.text);
  assert.ok(m, `no reset link in mail: ${msg.text}`);
  return decodeURIComponent(m[1]!);
}

const forgot = (env: TestEnv, email: string) => request(env.app).post("/api/auth/forgot-password").send({ email });
const reset = (env: TestEnv, token: string, newPassword = "brand-new-pass") =>
  request(env.app).post("/api/auth/reset-password").send({ token, newPassword });
const me = async (env: TestEnv, token: string) => (await request(env.app).get("/api/auth/me").set(auth(token))).status;
const login = (env: TestEnv, loginValue: string, password: string) =>
  request(env.app).post("/api/auth/login").send({ login: loginValue, password });

/** Register a user, request a reset and return the emailed raw token. */
async function issueToken(env: TestEnv, outbox: MailMessage[], name: string) {
  const u = await registerUser(env, name);
  const res = await forgot(env, `${name}@test.uz`);
  assert.equal(res.status, 200);
  const msg = outbox.at(-1);
  assert.ok(msg);
  return { user: u, token: tokenFrom(msg) };
}

test("forgot-password answers the same for unknown and known emails", async () => {
  const env = makeTestEnv();
  const outbox = fakeMailer(env);
  await registerUser(env, "known_user");

  const unknown = await forgot(env, "nobody@test.uz");
  const known = await forgot(env, "known_user@test.uz");
  assert.equal(unknown.status, 200);
  assert.equal(known.status, 200);
  assert.deepEqual(unknown.body, known.body);
  assert.deepEqual(unknown.body, { ok: true, message: FORGOT_PASSWORD_MESSAGE });

  assert.equal(outbox.length, 1, "only the existing account gets an email");
  assert.equal(outbox[0]!.to, "known_user@test.uz");
  const rows = env.ctx.db.prepare("SELECT COUNT(*) AS n FROM password_resets").get() as { n: number };
  assert.equal(rows.n, 1);
});

test("forgot-password validates the email format", async () => {
  const env = makeTestEnv();
  for (const email of ["", "not-an-email", 42, null]) {
    const res = await request(env.app).post("/api/auth/forgot-password").send({ email });
    assert.equal(res.status, 400, JSON.stringify(email));
    assert.equal(res.body.error.code, "BAD_REQUEST");
  }
});

test("mailer receives a link built from APP_URL; the email lookup is case-insensitive", async () => {
  const env = makeTestEnv();
  env.ctx.config.publicUrl = "https://bilim.example.uz";
  const outbox = fakeMailer(env);
  await registerUser(env, "mail_user");

  assert.equal((await forgot(env, "  MAIL_User@Test.UZ ")).status, 200);
  assert.equal(outbox.length, 1);
  const msg = outbox[0]!;
  assert.equal(msg.to, "mail_user@test.uz");
  assert.match(msg.subject, /parol/i);
  assert.match(msg.text, /https:\/\/bilim\.example\.uz\/reset-password\?token=[A-Za-z0-9_-]{40,}/);
  assert.match(msg.text, /30 daqiqa/);
});

test("the token is stored only as a SHA-256 hash", async () => {
  const env = makeTestEnv();
  const outbox = fakeMailer(env);
  const { user, token } = await issueToken(env, outbox, "hash_user");
  const rows = env.ctx.db.prepare("SELECT * FROM password_resets").all() as Array<Record<string, unknown>>;
  assert.equal(rows.length, 1);
  const row = rows[0]!;
  assert.equal(row.user_id, user.id);
  assert.equal(row.token_hash, createHash("sha256").update(token).digest("hex"));
  assert.ok(!JSON.stringify(rows).includes(token), "raw token must never be stored");
  assert.equal(row.used_at, null);
  assert.equal(
    new Date(row.expires_at as string).getTime() - new Date(row.created_at as string).getTime(),
    30 * 60_000,
  );
});

test("reset sets the new password, signs in, and the token is single-use", async () => {
  const env = makeTestEnv();
  const outbox = fakeMailer(env);
  const { user, token } = await issueToken(env, outbox, "single_use");

  const ok = await reset(env, token);
  assert.equal(ok.status, 200);
  assert.ok(ok.body.token);
  assert.equal(ok.body.user.id, user.id);
  assert.equal(ok.body.user.username, "single_use");
  assert.equal(ok.body.user.password_hash, undefined);
  assert.equal(await me(env, ok.body.token), 200);

  assert.equal((await login(env, "single_use", PASSWORD)).status, 401);
  assert.equal((await login(env, "single_use", "brand-new-pass")).status, 200);

  const again = await reset(env, token, "another-pass-1");
  assert.equal(again.status, 400);
  assert.equal(again.body.error.code, "INVALID_RESET_TOKEN");
  assert.equal((await login(env, "single_use", "brand-new-pass")).status, 200);
});

test("two concurrent resets with one token: exactly one wins", async () => {
  const env = makeTestEnv();
  const outbox = fakeMailer(env);
  const { token } = await issueToken(env, outbox, "race_user");
  const [a, b] = await Promise.all([reset(env, token, "first-password"), reset(env, token, "second-password")]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [200, 400]);
  const winner = a.status === 200 ? "first-password" : "second-password";
  assert.equal((await login(env, "race_user", winner)).status, 200);
  const tv = env.ctx.db.prepare("SELECT token_version FROM users WHERE username = 'race_user'").get() as {
    token_version: number;
  };
  assert.equal(tv.token_version, 1);
});

test("tokens expire after 30 minutes", async () => {
  const env = makeTestEnv();
  const outbox = fakeMailer(env);
  const { token: early } = await issueToken(env, outbox, "expiry_user");
  advance(env, 29 * 60);
  assert.equal((await reset(env, early)).status, 200);

  assert.equal((await forgot(env, "expiry_user@test.uz")).status, 200);
  const late = tokenFrom(outbox.at(-1)!);
  advance(env, 30 * 60);
  const res = await reset(env, late, "too-late-pass");
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, "INVALID_RESET_TOKEN");
  assert.match(res.body.error.message, /yaroqsiz|muddati/);
  assert.equal((await login(env, "expiry_user", "too-late-pass")).status, 401);
});

test("a new request invalidates older unused tokens", async () => {
  const env = makeTestEnv();
  const outbox = fakeMailer(env);
  const { token: first } = await issueToken(env, outbox, "twice_user");
  assert.equal((await forgot(env, "twice_user@test.uz")).status, 200);
  const second = tokenFrom(outbox.at(-1)!);
  assert.notEqual(first, second);

  assert.equal((await reset(env, first)).status, 400);
  assert.equal((await reset(env, second)).status, 200);
});

test("reset revokes every existing session and publishes session:revoked", async () => {
  const env = makeTestEnv();
  const outbox = fakeMailer(env);
  const { user, token } = await issueToken(env, outbox, "revoke_user");
  const other = await registerUser(env, "revoke_bystander");
  const secondDevice = (await login(env, "revoke_user", PASSWORD)).body.token as string;
  const events: Array<{ userId: number; tokenVersion: number }> = [];
  env.ctx.bus.on("session:revoked", (e) => events.push(e));

  const res = await reset(env, token);
  assert.equal(res.status, 200);
  assert.equal(await me(env, user.token), 401);
  assert.equal(await me(env, secondDevice), 401);
  assert.equal(await me(env, res.body.token), 200);
  assert.equal(await me(env, other.token), 200);
  assert.deepEqual(events, [{ userId: user.id, tokenVersion: 1 }]);
});

test("invalid input: bad tokens and weak passwords are rejected without side effects", async () => {
  const env = makeTestEnv();
  const outbox = fakeMailer(env);
  const { user, token } = await issueToken(env, outbox, "invalid_user");

  const garbage = await reset(env, "x".repeat(43));
  assert.equal(garbage.status, 400);
  assert.equal(garbage.body.error.code, "INVALID_RESET_TOKEN");

  for (const newPassword of ["short", "ы".repeat(37)]) {
    const bad = await reset(env, token, newPassword);
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, "BAD_REQUEST");
    assert.ok(bad.body.error.details.some((d: { path: string }) => d.path === "newPassword"));
  }
  const missing = await request(env.app).post("/api/auth/reset-password").send({ newPassword: "brand-new-pass" });
  assert.equal(missing.status, 400);

  // The token survived the rejected attempts and the session is untouched.
  assert.equal(await me(env, user.token), 200);
  assert.equal((await reset(env, token, "ы".repeat(36))).status, 200);
  assert.equal((await login(env, "invalid_user", "ы".repeat(36))).status, 200);
});

test("a Google-only account can set a password via reset", async () => {
  const env = makeTestEnv();
  const outbox = fakeMailer(env);
  env.ctx.config.google.clientId = "test-client.apps.googleusercontent.com";
  env.ctx.googleVerifier = async (t: string): Promise<GoogleIdentity> => {
    const [, sub, email] = t.split(":");
    return { sub: sub!, email: email!, emailVerified: true, name: "Google User" };
  };
  const g = await request(env.app).post("/api/auth/google").send({ credential: "tok:g-91:greset@gmail.com".padEnd(24, "_") });
  assert.equal(g.status, 200);

  assert.equal((await forgot(env, "greset@gmail.com")).status, 200);
  const res = await reset(env, tokenFrom(outbox.at(-1)!), "google-set-pass");
  assert.equal(res.status, 200);
  assert.equal(res.body.user.id, g.body.user.id);
  assert.equal((await login(env, "greset@gmail.com", "google-set-pass")).status, 200);
});

test("mailer failure or absence never changes the answer; production never logs the token", async () => {
  const env = makeTestEnv();
  await registerUser(env, "nomail_user");
  const logs: string[] = [];
  const orig = { log: console.log, warn: console.warn, error: console.error };
  const capture = (...args: unknown[]) => void logs.push(args.map(String).join(" "));
  console.log = console.warn = console.error = capture;
  try {
    env.ctx.mailer = async () => {
      throw new Error("smtp down");
    };
    assert.equal((await forgot(env, "nomail_user@test.uz")).status, 200);
    await new Promise((r) => setImmediate(r));
    assert.ok(logs.some((l) => l.includes("smtp down")));

    // No mailer in test/dev: the link is logged for the developer.
    env.ctx.mailer = null;
    logs.length = 0;
    assert.equal((await forgot(env, "nomail_user@test.uz")).status, 200);
    assert.ok(logs.some((l) => l.startsWith("[password-reset]") && l.includes("/reset-password?token=")));

    // No mailer in production: only a warning, never the link.
    env.ctx.config.env = "production";
    logs.length = 0;
    assert.equal((await forgot(env, "nomail_user@test.uz")).status, 200);
    assert.ok(logs.some((l) => l.includes("not configured")));
    assert.ok(!logs.some((l) => l.includes("token=")));
  } finally {
    Object.assign(console, orig);
  }
});

test("forgot-password is rate-limited per email and per IP; reset per IP", async () => {
  const env = makeTestEnv();
  const outbox = fakeMailer(env);
  await registerUser(env, "rl_reset");
  env.ctx.config.rateLimitEnabled = true;

  // Per email: 3 per 15 minutes (regardless of whether the account exists).
  for (let i = 0; i < 3; i++) assert.equal((await forgot(env, "rl_reset@test.uz")).status, 200);
  const blocked = await forgot(env, "RL_RESET@test.uz");
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error.code, "RATE_LIMITED");
  assert.equal(outbox.length, 3);

  // Per IP: 10 per 15 minutes across all emails (4 used above).
  for (let i = 0; i < 6; i++) assert.equal((await forgot(env, `someone${i}@test.uz`)).status, 200);
  assert.equal((await forgot(env, "fresh@test.uz")).status, 429);

  // The windows slide with the injected clock.
  advance(env, 15 * 60 + 1);
  assert.equal((await forgot(env, "rl_reset@test.uz")).status, 200);
  assert.equal(outbox.length, 4);

  // Reset attempts: 20 per 15 minutes per IP.
  for (let i = 0; i < 20; i++) assert.equal((await reset(env, "y".repeat(43))).status, 400);
  const resetBlocked = await reset(env, tokenFrom(outbox.at(-1)!));
  assert.equal(resetBlocked.status, 429);
  advance(env, 15 * 60 + 1);
  // Still within the token's 30-minute lifetime.
  assert.equal((await reset(env, tokenFrom(outbox.at(-1)!))).status, 200);
});
