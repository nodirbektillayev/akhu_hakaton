import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { openDb, tx } from "../src/db/index.ts";
import { auth, makeTestEnv, registerUser } from "./helpers.ts";

test("tx: commits on success, rolls back on error", () => {
  const db = openDb(":memory:");
  db.exec("CREATE TABLE t (v INTEGER)");
  assert.equal(
    tx(db, () => {
      db.prepare("INSERT INTO t VALUES (1)").run();
      return "ok";
    }),
    "ok",
  );
  assert.throws(
    () =>
      tx(db, () => {
        db.prepare("INSERT INTO t VALUES (2)").run();
        throw new Error("boom");
      }),
    /boom/,
  );
  assert.equal(db.isTransaction, false);
  assert.deepEqual(
    (db.prepare("SELECT v FROM t").all() as Array<{ v: number }>).map((r) => r.v),
    [1],
  );
});

test("tx: original error is kept when the transaction is already gone", (t) => {
  const errorLog = t.mock.method(console, "error", () => {});
  const db = openDb(":memory:");
  // fn ends the transaction itself (like SQLite auto-rolling back), then fails:
  // the caller must see "original", not "cannot rollback - no transaction is active".
  assert.throws(
    () =>
      tx(db, () => {
        db.exec("ROLLBACK");
        throw new Error("original");
      }),
    /^Error: original$/,
  );
  assert.equal(db.isTransaction, false);
  assert.equal(errorLog.mock.callCount(), 0);
  // the connection is still usable
  assert.equal(tx(db, () => 42), 42);
});

test("bad URL encoding is a 400 JSON error, not a 500, and is not logged", async (t) => {
  const errorLog = t.mock.method(console, "error", () => {});
  const env = makeTestEnv();
  const { token } = await registerUser(env);
  for (const path of ["/api/courses/%E0", "/api/channels/%E0/messages", "/api/courses/%E0/channels", "/api/battles/%E0"]) {
    const res = await request(env.app).get(path).set(auth(token));
    assert.equal(res.status, 400, path);
    assert.deepEqual(res.body, { error: { code: "BAD_REQUEST", message: "So'rov noto'g'ri" } }, path);
  }
  assert.equal(errorLog.mock.callCount(), 0);
});

test("oversized JSON body is still 413 PAYLOAD_TOO_LARGE", async () => {
  const env = makeTestEnv();
  const res = await request(env.app)
    .post("/api/auth/login")
    .set("Content-Type", "application/json")
    .send(JSON.stringify({ login: "x".repeat(200 * 1024), password: "x" }));
  assert.equal(res.status, 413);
  assert.equal(res.body.error.code, "PAYLOAD_TOO_LARGE");
});
