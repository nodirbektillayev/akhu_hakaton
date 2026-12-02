import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openDb, runMigrations, MIGRATIONS, type Db, type Migration } from "../src/db/index.ts";
import { validateMigrations } from "../src/db/migrate.ts";
import { stmt, stmtCacheSize, STMT_CACHE_LIMIT } from "../src/lib/db-stmt.ts";

const dir = mkdtempSync(join(tmpdir(), "bilim-migrations-"));
after(() => rmSync(dir, { recursive: true, force: true }));
let fileCounter = 0;
const dbFile = () => join(dir, `t${++fileCounter}.sqlite`);
const silent = { log: () => {} };

const APP_TABLES = [
  "battle_wins",
  "certificates",
  "battles",
  "channels",
  "coin_transactions",
  "courses",
  "daily_activity",
  "duels",
  "enrollments",
  "game_sessions",
  "messages",
  "notifications",
  "password_resets",
  "quiz_attempts",
  "quizzes",
  "topic_progress",
  "topic_views",
  "topics",
  "user_achievements",
  "users",
  // engagement (009)
  "league_awards",
  "league_weeks",
  "quest_chests",
  "shop_purchases",
  "streak_freeze_uses",
  "user_items",
  "user_quests",
];

function tables(db: Db): string[] {
  return (
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all() as Array<{ name: string }>
  ).map((r) => r.name);
}

function migrationRows(db: Db) {
  const rows = db.prepare("SELECT version, name, applied_at FROM schema_migrations ORDER BY version").all() as Array<{
    version: number;
    name: string;
    applied_at: string;
  }>;
  return rows.map((r) => ({ ...r }));
}

function schemaSnapshot(db: Db): string[] {
  return (
    db
      .prepare(
        "SELECT type || ':' || name || ':' || COALESCE(sql, '') AS s FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name",
      )
      .all() as Array<{ s: string }>
  ).map((r) => r.s);
}

const NOW = new Date("2026-03-10T06:00:00Z");

test("migration list is well formed and 001 is the initial schema", () => {
  validateMigrations(MIGRATIONS);
  assert.equal(MIGRATIONS[0].version, 1);
  assert.equal(MIGRATIONS[0].name, "initial_schema");
  assert.throws(() => validateMigrations([{ version: 2, name: "a", up: "" }, { version: 1, name: "b", up: "" }]), /order/);
  assert.throws(() => validateMigrations([{ version: 1, name: "a", up: "" }, { version: 1, name: "b", up: "" }]), /duplicated/);
  assert.throws(() => validateMigrations([{ version: 0, name: "a", up: "" }]), /invalid migration version/);
  assert.throws(() => validateMigrations([{ version: 1, name: "Bad Name", up: "" }]), /invalid migration name/);
});

test("fresh DB: every migration applied and recorded, full schema present", () => {
  const db = openDb(":memory:", { now: () => NOW });
  assert.deepEqual(tables(db), [...APP_TABLES, "schema_migrations"].sort());
  assert.deepEqual(
    migrationRows(db),
    MIGRATIONS.map((m) => ({ version: m.version, name: m.name, applied_at: NOW.toISOString() })),
  );
  // connection pragmas are still set
  assert.equal((db.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number }).foreign_keys, 1);
  db.close();
});

test("re-opening a file DB is idempotent and keeps data", () => {
  const path = dbFile();
  const first = openDb(path, silent);
  first
    .prepare(
      "INSERT INTO users (username, email, password_hash, display_name, created_at) VALUES ('ali', 'ali@x.uz', 'h', 'Ali', ?)",
    )
    .run(NOW.toISOString());
  const rowsBefore = migrationRows(first);
  const schemaBefore = schemaSnapshot(first);
  first.close();

  const logs: string[] = [];
  const second = openDb(path, { log: (m) => logs.push(m) });
  assert.deepEqual(migrationRows(second), rowsBefore);
  assert.deepEqual(schemaSnapshot(second), schemaBefore);
  assert.deepEqual(logs, [], "nothing to apply on re-open");
  assert.deepEqual(runMigrations(second), { applied: [], legacy: false, version: MIGRATIONS.at(-1)!.version });
  assert.equal((second.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n, 1);
  second.close();
});

test("legacy DB (old ad-hoc schema, no schema_migrations) is adopted without losing data", () => {
  const path = dbFile();
  // Build a DB the way the pre-migration code did, from an older build that had no
  // topic_views/battles/battle_wins yet, with some data in it.
  const legacy = new DatabaseSync(path);
  legacy.exec("PRAGMA foreign_keys = ON;");
  legacy.exec(MIGRATIONS[0].up as string);
  legacy.exec("DROP TABLE battle_wins; DROP TABLE battles; DROP TABLE topic_views;");
  legacy
    .prepare(
      "INSERT INTO users (username, email, password_hash, display_name, coins, created_at) VALUES ('vali', 'vali@x.uz', 'h', 'Vali', 42, ?)",
    )
    .run(NOW.toISOString());
  legacy.prepare("INSERT INTO courses (slug, title, description, created_at) VALUES ('c', 'C', 'd', ?)").run(NOW.toISOString());
  legacy.close();

  const logs: string[] = [];
  const db = openDb(path, { now: () => NOW, log: (m) => logs.push(m) });
  assert.deepEqual(tables(db), [...APP_TABLES, "schema_migrations"].sort());
  assert.deepEqual(
    migrationRows(db).map((r) => r.version),
    MIGRATIONS.map((m) => m.version),
  );
  assert.ok(logs.some((m) => /legacy schema detected/.test(m)), logs.join("\n"));
  const user = db.prepare("SELECT username, coins FROM users").get() as { username: string; coins: number };
  assert.deepEqual({ ...user }, { username: "vali", coins: 42 });
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM courses").get() as { n: number }).n, 1);
  // the tables 001 added work, including their foreign keys
  db.prepare("INSERT INTO topics (course_id, position, title, video_url, summary) VALUES (1, 1, 't', 'v', 's')").run();
  db.prepare("INSERT INTO topic_views (user_id, topic_id, first_opened_at) VALUES (1, 1, ?)").run(NOW.toISOString());
  assert.throws(() =>
    db.prepare("INSERT INTO topic_views (user_id, topic_id, first_opened_at) VALUES (99, 1, ?)").run(NOW.toISOString()),
  );
  db.close();

  // and from then on it is an ordinary migrated DB
  const again = openDb(path, silent);
  assert.deepEqual(runMigrations(again), { applied: [], legacy: false, version: MIGRATIONS.at(-1)!.version });
  again.close();
});

test("legacy DB with the full current schema: identical result to a fresh DB", () => {
  const legacy = new DatabaseSync(":memory:");
  legacy.exec(MIGRATIONS[0].up as string);
  const result = runMigrations(legacy);
  assert.equal(result.legacy, true);
  assert.deepEqual(result.applied, MIGRATIONS.map((m) => m.version));
  const fresh = openDb(":memory:");
  assert.deepEqual(schemaSnapshot(legacy), schemaSnapshot(fresh));
  legacy.close();
  fresh.close();
});

test("later migrations are applied in order, only once, on top of an existing DB", () => {
  const path = dbFile();
  openDb(path, silent).close();
  const calls: number[] = [];
  const extra: Migration[] = [
    ...MIGRATIONS,
    { version: 900, name: "add_bio", up: "ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT ''" },
    {
      version: 901,
      name: "fn_migration",
      up: (db) => {
        calls.push(901);
        db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL)");
      },
    },
  ];
  const db = openDb(path, { migrations: extra, ...silent });
  assert.deepEqual(
    migrationRows(db).map((r) => `${r.version}:${r.name}`),
    [...MIGRATIONS.map((m) => `${m.version}:${m.name}`), "900:add_bio", "901:fn_migration"],
  );
  assert.ok((db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>).some((c) => c.name === "bio"));
  assert.deepEqual(runMigrations(db, extra), { applied: [], legacy: false, version: 901 });
  assert.deepEqual(calls, [901]);
  db.close();
});

test("a failing migration rolls back completely and blocks the open; earlier ones stay applied", () => {
  const path = dbFile();
  const broken: Migration[] = [
    ...MIGRATIONS,
    { version: 900, name: "good", up: "CREATE TABLE good_one (id INTEGER PRIMARY KEY)" },
    {
      version: 901,
      name: "bad",
      // the first statement succeeds, the second fails: neither may survive
      up: "CREATE TABLE half_done (id INTEGER PRIMARY KEY); INSERT INTO no_such_table VALUES (1);",
    },
    { version: 902, name: "after_bad", up: "CREATE TABLE after_bad (id INTEGER PRIMARY KEY)" },
  ];
  assert.throws(() => openDb(path, { migrations: broken, ...silent }), /no_such_table/);

  const check = new DatabaseSync(path);
  const names = tables(check);
  assert.ok(names.includes("good_one"));
  assert.ok(!names.includes("half_done"), "partial migration must be rolled back");
  assert.ok(!names.includes("after_bad"), "later migrations must not run after a failure");
  assert.deepEqual(
    migrationRows(check).map((r) => r.version),
    [...MIGRATIONS.map((m) => m.version), 900],
  );
  assert.equal(check.isTransaction, false);
  check.close();

  // a fixed migration is picked up on the next open
  const fixed = broken.map((m) =>
    m.version === 901 ? { ...m, up: "CREATE TABLE half_done (id INTEGER PRIMARY KEY)" } : m,
  );
  const db = openDb(path, { migrations: fixed, ...silent });
  assert.deepEqual(
    migrationRows(db).map((r) => r.version),
    [...MIGRATIONS.map((m) => m.version), 900, 901, 902],
  );
  db.close();
});

test("a function migration that throws rolls back its writes", () => {
  const db = openDb(":memory:");
  assert.throws(
    () =>
      runMigrations(db, [
        ...MIGRATIONS,
        {
          version: 900,
          name: "throws",
          up: (d) => {
            d.exec("CREATE TABLE temp_fn (id INTEGER)");
            throw new Error("boom");
          },
        },
      ]),
    /boom/,
  );
  assert.ok(!tables(db).includes("temp_fn"));
  assert.equal(db.isTransaction, false);
  assert.deepEqual(
    migrationRows(db).map((r) => r.version),
    MIGRATIONS.map((m) => m.version),
  );
  db.close();
});

test("a DB migrated by a newer build only warns", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const db = openDb(":memory:");
  db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (999, 'future', ?)").run(NOW.toISOString());
  assert.deepEqual(runMigrations(db), { applied: [], legacy: false, version: 999 });
  assert.equal(warn.mock.callCount(), 1);
  assert.match(String(warn.mock.calls[0].arguments[0]), /newer than this build/);
  db.close();
});

test("stmt(): one prepared statement per (connection, SQL)", () => {
  const a = openDb(":memory:");
  const b = openDb(":memory:");
  const sql = "SELECT COUNT(*) AS n FROM users";
  const s1 = stmt(a, sql);
  assert.equal(stmt(a, sql), s1);
  assert.notEqual(stmt(b, sql), s1);
  assert.notEqual(stmt(a, "SELECT 1 AS one"), s1);
  assert.equal(stmtCacheSize(a), 2);
  assert.deepEqual({ ...(s1.get() as object) }, { n: 0 });
  // cached statements are reusable with different parameters
  const byName = stmt(a, "SELECT ? AS v");
  assert.deepEqual({ ...(byName.get(1) as object) }, { v: 1 });
  assert.deepEqual({ ...(stmt(a, "SELECT ? AS v").get(2) as object) }, { v: 2 });
  // bounded
  for (let i = 0; i < STMT_CACHE_LIMIT + 10; i++) stmt(a, `SELECT ${i} AS v`);
  assert.ok(stmtCacheSize(a) <= STMT_CACHE_LIMIT);
  a.close();
  b.close();
});
