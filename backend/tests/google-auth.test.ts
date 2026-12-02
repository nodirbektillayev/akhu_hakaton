import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import type { GoogleIdentity } from "../src/context.ts";
import { auth, makeTestEnv, registerUser } from "./helpers.ts";

/** Fake verifier: tokens look like "tok:<sub>:<email>:<verified 0|1>:<name>". */
function fakeGoogle(env: ReturnType<typeof makeTestEnv>) {
  env.ctx.config.google.clientId = "test-client.apps.googleusercontent.com";
  env.ctx.googleVerifier = async (token: string): Promise<GoogleIdentity> => {
    const [kind, sub, email, verified, name] = token.split(":");
    if (kind !== "tok") throw new Error("bad signature");
    return { sub, email, emailVerified: verified === "1", name: name || null };
  };
}

const tok = (sub: string, email: string, verified = 1, name = "Ali Valiyev") =>
  `tok:${sub}:${email}:${verified}:${name}`.padEnd(24, "_");

test("config reports whether Google sign-in is enabled", async () => {
  const env = makeTestEnv();
  const off = await request(env.app).get("/api/auth/config");
  assert.deepEqual(off.body, { googleClientId: null });
  const disabled = await request(env.app).post("/api/auth/google").send({ credential: "x".repeat(30) });
  assert.equal(disabled.status, 503);
  assert.equal(disabled.body.error.code, "GOOGLE_DISABLED");

  fakeGoogle(env);
  const on = await request(env.app).get("/api/auth/config");
  assert.equal(on.body.googleClientId, "test-client.apps.googleusercontent.com");
});

test("new Google user gets an account and a working token", async () => {
  const env = makeTestEnv();
  fakeGoogle(env);
  const res = await request(env.app).post("/api/auth/google").send({ credential: tok("g-1", "ali.valiyev@gmail.com") });
  assert.equal(res.status, 200);
  assert.equal(res.body.user.email, "ali.valiyev@gmail.com");
  assert.equal(res.body.user.displayName, "Ali Valiyev");
  assert.equal(res.body.user.username, "ali_valiyev");
  const me = await request(env.app).get("/api/auth/me").set(auth(res.body.token));
  assert.equal(me.status, 200);

  // Same Google account again -> same user, no duplicate.
  const again = await request(env.app).post("/api/auth/google").send({ credential: tok("g-1", "ali.valiyev@gmail.com") });
  assert.equal(again.body.user.id, res.body.user.id);
  const n = env.ctx.db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number };
  assert.equal(n.n, 1);
});

test("Google-only accounts cannot log in with a password", async () => {
  const env = makeTestEnv();
  fakeGoogle(env);
  await request(env.app).post("/api/auth/google").send({ credential: tok("g-2", "only@gmail.com") });
  for (const password of ["", "anything12", "x"]) {
    const res = await request(env.app).post("/api/auth/login").send({ login: "only@gmail.com", password: password || "p" });
    assert.equal(res.status, 401);
  }
});

test("existing email/password account is linked, password still works", async () => {
  const env = makeTestEnv();
  fakeGoogle(env);
  const local = await registerUser(env, "linkme");
  const res = await request(env.app).post("/api/auth/google").send({ credential: tok("g-3", "linkme@test.uz") });
  assert.equal(res.status, 200);
  assert.equal(res.body.user.id, local.id);
  const pw = await request(env.app).post("/api/auth/login").send({ login: "linkme", password: "password123" });
  assert.equal(pw.status, 200);
  // A different Google account claiming the same email is refused.
  const other = await request(env.app).post("/api/auth/google").send({ credential: tok("g-other", "linkme@test.uz") });
  assert.equal(other.status, 409);
});

test("invalid token and unverified email are rejected; username collisions get a suffix", async () => {
  const env = makeTestEnv();
  fakeGoogle(env);
  const bad = await request(env.app).post("/api/auth/google").send({ credential: "forged-token-value-000000" });
  assert.equal(bad.status, 401);
  const unverified = await request(env.app).post("/api/auth/google").send({ credential: tok("g-4", "nov@gmail.com", 0) });
  assert.equal(unverified.status, 401);
  const short = await request(env.app).post("/api/auth/google").send({ credential: "short" });
  assert.equal(short.status, 400);

  await registerUser(env, "sardor");
  const res = await request(env.app).post("/api/auth/google").send({ credential: tok("g-5", "sardor@gmail.com") });
  assert.equal(res.status, 200);
  assert.equal(res.body.user.username, "sardor2");
});
