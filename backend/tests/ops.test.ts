import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import request from "supertest";
import { loadConfig, parseBoolFlag } from "../src/config.ts";
import { openDb } from "../src/db/index.ts";
import { createContext } from "../src/context.ts";
import { createApp } from "../src/app.ts";
import { createLogger, type Logger } from "../src/lib/logger.ts";
import { sanitizeRequestId } from "../src/middleware/request-id.ts";
import { inlineScriptHashes, loadSpa } from "../src/middleware/static.ts";
import { makeTestEnv } from "./helpers.ts";

const INLINE = `try { document.documentElement.dataset.x = "1"; } catch (e) {}`;
const INDEX_HTML = `<!doctype html><html><head>
<script>${INLINE}</script>
<script type="module" crossorigin src="/assets/index-abc123.js"></script>
</head><body><div id="root"></div></body></html>`;

let dir = "";
before(() => {
  dir = mkdtempSync(join(tmpdir(), "bilim-spa-"));
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "index.html"), INDEX_HTML);
  writeFileSync(join(dir, "assets", "index-abc123.js"), "console.log('app');");
  writeFileSync(join(dir, "favicon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
});
after(() => {
  rmSync(dir, { recursive: true, force: true });
});

function makeApp(opts: { serveStatic?: boolean; logger?: Logger } = {}) {
  process.env.NODE_ENV = "test";
  const db = openDb(":memory:");
  const ctx = createContext({
    db,
    config: loadConfig({
      env: "test",
      rateLimitEnabled: false,
      serveStatic: opts.serveStatic ?? true,
      staticDir: dir,
      publicUrl: "http://localhost:5173",
    }),
  });
  return { db, ctx, app: createApp(ctx, { logger: opts.logger }) };
}

/* ---------------- request id ---------------- */

test("request id: generated when absent, echoed when safe, replaced when unsafe", async () => {
  const { app } = makeTestEnv();
  const gen = await request(app).get("/api/health");
  assert.match(gen.headers["x-request-id"] ?? "", /^[0-9a-f-]{36}$/);

  const echoed = await request(app).get("/api/health").set("X-Request-Id", "abc-123.DEF_4:5");
  assert.equal(echoed.headers["x-request-id"], "abc-123.DEF_4:5");

  for (const bad of ["has space", "x".repeat(65), "<script>", "a\tb", "ünï"]) {
    const res = await request(app).get("/api/health").set("X-Request-Id", bad);
    assert.notEqual(res.headers["x-request-id"], bad);
    assert.match(res.headers["x-request-id"] ?? "", /^[0-9a-f-]{36}$/);
  }
  assert.equal(sanitizeRequestId(""), null);
  assert.equal(sanitizeRequestId(undefined), null);
});

test("request id: also on 404 JSON and in 500 bodies + error log", async () => {
  const lines: Array<{ msg: string; fields?: Record<string, unknown> }> = [];
  const logger: Logger = {
    format: "silent",
    info: () => {},
    warn: () => {},
    error: (msg, fields) => lines.push({ msg, fields }),
  };
  const { app, db } = makeApp({ serveStatic: false, logger });
  const nf = await request(app).get("/api/nope").set("X-Request-Id", "req-404");
  assert.equal(nf.status, 404);
  assert.equal(nf.headers["x-request-id"], "req-404");

  // Sign up, then close the DB: auth (and every DB-backed route) now throws a non-HTTP error.
  const reg = await request(app)
    .post("/api/auth/register")
    .send({ username: "opsuser", email: "opsuser@test.uz", password: "password123", displayName: "Ops" });
  assert.equal(reg.status, 201);
  db.close();
  const res = await request(app)
    .get("/api/courses?secret=1")
    .set("Authorization", `Bearer ${reg.body.token}`)
    .set("X-Request-Id", "req-500");
  assert.equal(res.status, 500);
  assert.equal(res.body.error.code, "INTERNAL");
  assert.equal(res.body.error.requestId, "req-500");
  const logged = lines.find((l) => l.fields?.reqId === "req-500");
  assert.ok(logged, "error log carries the request id");
  assert.equal(logged.fields?.path, "/api/courses");
});

test("access log: json line without query string or auth header", async () => {
  const out: Array<Record<string, unknown>> = [];
  const logger: Logger = {
    format: "json",
    info: (msg, fields) => out.push({ msg, ...fields }),
    warn: () => {},
    error: () => {},
  };
  const { app } = makeApp({ serveStatic: false, logger });
  await request(app)
    .get("/api/courses?token=secret123&x=1")
    .set("Authorization", "Bearer not-a-real-token")
    .set("X-Request-Id", "log-1");
  await new Promise((r) => setImmediate(r));
  const line = out.find((l) => l.reqId === "log-1");
  assert.ok(line);
  assert.equal(line.method, "GET");
  assert.equal(line.path, "/api/courses");
  assert.equal(typeof line.status, "number");
  assert.equal(typeof line.durationMs, "number");
  const serialized = JSON.stringify(out);
  assert.ok(!serialized.includes("secret123"));
  assert.ok(!serialized.includes("not-a-real-token"));

  // Successful health probes are not logged.
  await request(app).get("/api/health/ready").set("X-Request-Id", "probe-1");
  await new Promise((r) => setImmediate(r));
  assert.equal(out.find((l) => l.reqId === "probe-1"), undefined);
});

test("logger: json format writes one parseable line with serialized error", () => {
  const writes: string[] = [];
  const orig = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string) => {
    writes.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    createLogger("json").error("boom", { reqId: "r1", err: new Error("kaput") });
  } finally {
    process.stderr.write = orig;
  }
  assert.equal(writes.length, 1);
  const parsed = JSON.parse(writes[0]!);
  assert.equal(parsed.level, "error");
  assert.equal(parsed.msg, "boom");
  assert.equal(parsed.reqId, "r1");
  assert.equal(parsed.err.message, "kaput");
});

/* ---------------- health ---------------- */

test("health: legacy, live and ready", async () => {
  const { app } = makeTestEnv();
  const legacy = await request(app).get("/api/health");
  assert.equal(legacy.status, 200);
  assert.deepEqual(legacy.body, { ok: true, ai: false });

  const live = await request(app).get("/api/health/live");
  assert.equal(live.status, 200);
  assert.equal(live.body.ok, true);

  const ready = await request(app).get("/api/health/ready");
  assert.equal(ready.status, 200);
  assert.equal(ready.body.ok, true);
  assert.deepEqual(ready.body.checks, { db: true, migrations: true, shuttingDown: false });
  assert.equal(ready.headers["cache-control"], "no-store");
});

test("health: ready is 503 when the DB is closed, while draining, or with pending migrations", async () => {
  const closedEnv = makeTestEnv();
  closedEnv.ctx.db.close();
  const closed = await request(closedEnv.app).get("/api/health/ready");
  assert.equal(closed.status, 503);
  assert.equal(closed.body.ok, false);
  assert.equal(closed.body.checks.db, false);
  // Liveness does not depend on the DB.
  assert.equal((await request(closedEnv.app).get("/api/health/live")).status, 200);

  const draining = makeTestEnv();
  draining.app.locals.shuttingDown = true;
  const d = await request(draining.app).get("/api/health/ready");
  assert.equal(d.status, 503);
  assert.equal(d.body.checks.shuttingDown, true);

  const behind = makeTestEnv();
  behind.ctx.db.exec("DELETE FROM schema_migrations WHERE version = (SELECT MAX(version) FROM schema_migrations)");
  const b = await request(behind.app).get("/api/health/ready");
  assert.equal(b.status, 503);
  assert.equal(b.body.checks.migrations, false);
});

/* ---------------- static SPA ---------------- */

test("static: index, SPA fallback and assets with the right cache headers", async () => {
  const { app } = makeApp();

  const root = await request(app).get("/");
  assert.equal(root.status, 200);
  assert.match(root.headers["content-type"] ?? "", /text\/html/);
  assert.equal(root.headers["cache-control"], "no-cache");
  assert.match(root.text, /<div id="root">/);

  for (const path of ["/courses", "/courses/1/topics/2", "/reset-password?token=abc", "/verify/BLM-1234"]) {
    const res = await request(app).get(path).set("Accept", "text/html");
    assert.equal(res.status, 200, path);
    assert.equal(res.headers["cache-control"], "no-cache", path);
    assert.match(res.text, /<div id="root">/, path);
  }

  const asset = await request(app).get("/assets/index-abc123.js");
  assert.equal(asset.status, 200);
  assert.match(asset.headers["content-type"] ?? "", /javascript/);
  assert.equal(asset.headers["cache-control"], "public, max-age=31536000, immutable");

  const indexFile = await request(app).get("/index.html");
  assert.equal(indexFile.status, 200);
  assert.equal(indexFile.headers["cache-control"], "no-cache");

  const favicon = await request(app).get("/favicon.svg");
  assert.equal(favicon.status, 200);
  assert.equal(favicon.headers["cache-control"], "public, max-age=3600");

  // A missing hashed asset is a real 404, never the HTML shell.
  const missing = await request(app).get("/assets/index-gone.js");
  assert.equal(missing.status, 404);
  assert.doesNotMatch(missing.text, /<div id="root">/);
});

test("static: /api and /socket.io never fall back to the SPA", async () => {
  const { app } = makeApp();
  const api = await request(app).get("/api/does-not-exist").set("Accept", "text/html");
  assert.equal(api.status, 404);
  assert.match(api.headers["content-type"] ?? "", /application\/json/);
  assert.equal(api.body.error.code, "NOT_FOUND");

  const apiRoot = await request(app).get("/api").set("Accept", "text/html");
  assert.equal(apiRoot.status, 404);
  assert.equal(apiRoot.body.error.code, "NOT_FOUND");

  const sock = await request(app).get("/socket.io/whatever").set("Accept", "text/html");
  assert.equal(sock.status, 404);
  assert.doesNotMatch(sock.text, /<div id="root">/);

  // Non-GET to an SPA path is not served the shell.
  const post = await request(app).post("/courses").send({});
  assert.equal(post.status, 404);

  // Real API routes still work.
  assert.equal((await request(app).get("/api/health/ready")).status, 200);
});

test("static: disabled = no SPA, every unknown path is the JSON 404", async () => {
  const { app } = makeApp({ serveStatic: false });
  const res = await request(app).get("/courses").set("Accept", "text/html");
  assert.equal(res.status, 404);
  assert.equal(res.body.error.code, "NOT_FOUND");
});

test("static: SERVE_STATIC on with a missing build fails fast", () => {
  assert.throws(() => loadSpa(join(dir, "nope")), /index\.html does not exist/);
});

/* ---------------- security headers ---------------- */

test("CSP: present, allows YouTube, Google sign-in and the inline theme script by hash", async () => {
  const { app } = makeApp();
  const res = await request(app).get("/");
  const csp = res.headers["content-security-policy"] ?? "";
  assert.ok(csp, "CSP header present");
  const hash = `'sha256-${createHash("sha256").update(INLINE, "utf8").digest("base64")}'`;
  assert.deepEqual(inlineScriptHashes(INDEX_HTML), [hash]);
  const directive = (name: string) => csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(`${name} `)) ?? "";
  assert.ok(directive("script-src").includes(hash));
  assert.ok(directive("script-src").includes("https://www.youtube.com"));
  assert.ok(directive("script-src").includes("https://accounts.google.com/gsi/client"));
  assert.ok(!directive("script-src").includes("'unsafe-inline'"));
  assert.ok(directive("frame-src").includes("https://www.youtube-nocookie.com"));
  assert.ok(directive("frame-src").includes("https://accounts.google.com/gsi/"));
  assert.ok(directive("connect-src").includes("'self'"));
  assert.ok(directive("connect-src").includes("ws://localhost:5173"), "APP_URL websocket origin");
  assert.ok(directive("media-src").includes("'self'") && directive("media-src").includes("blob:"));
  const pp = res.headers["permissions-policy"] ?? "";
  for (const feature of ["camera=(self)", "microphone=(self)", "display-capture=(self)"]) {
    assert.ok(pp.includes(feature), feature);
  }
  assert.ok(directive("img-src").includes("https:"));
  assert.ok(directive("font-src").includes("https://fonts.gstatic.com"));
  assert.equal(directive("object-src"), "object-src 'none'");
  // Plain-http public URL (test default): no upgrade-insecure-requests.
  assert.ok(!csp.includes("upgrade-insecure-requests"));
  assert.equal(res.headers["referrer-policy"], "strict-origin-when-cross-origin");
  assert.equal(res.headers["cross-origin-opener-policy"], "same-origin-allow-popups");

  // API responses carry the same headers.
  const api = await request(app).get("/api/health");
  assert.ok(api.headers["content-security-policy"]);
});

test("CSP: https public URL adds upgrade-insecure-requests", async () => {
  process.env.NODE_ENV = "test";
  const ctx = createContext({
    db: openDb(":memory:"),
    config: loadConfig({ env: "test", serveStatic: false, publicUrl: "https://bilim.example.uz" }),
  });
  const res = await request(createApp(ctx)).get("/api/health");
  const csp = res.headers["content-security-policy"] ?? "";
  assert.ok(csp.includes("upgrade-insecure-requests"));
  assert.ok(csp.includes("wss://bilim.example.uz"));
});

test("config: SERVE_STATIC flag parsing", () => {
  assert.equal(parseBoolFlag("X", undefined), null);
  assert.equal(parseBoolFlag("X", ""), null);
  assert.equal(parseBoolFlag("X", "1"), true);
  assert.equal(parseBoolFlag("X", "true"), true);
  assert.equal(parseBoolFlag("X", "0"), false);
  assert.throws(() => parseBoolFlag("X", "maybe"), /X must be/);
});
