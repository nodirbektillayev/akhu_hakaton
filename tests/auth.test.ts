import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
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
