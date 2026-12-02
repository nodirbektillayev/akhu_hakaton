import { tx, type Db } from "./tx.ts";
import { MIGRATIONS, type Migration } from "./migrations.ts";

export interface MigrateOptions {
  /** Clock for schema_migrations.applied_at (tests). */
  now?: () => Date;
  /** Progress messages; silent when omitted. */
  log?: (message: string) => void;
}

export interface MigrateResult {
  /** Versions applied by this call, in order. */
  applied: number[];
  /** The database had tables from the pre-migration (ad-hoc) schema and no schema_migrations. */
  legacy: boolean;
  /** Highest version recorded in schema_migrations after the run (0 if none). */
  version: number;
}

const label = (m: Migration) => `${String(m.version).padStart(3, "0")}_${m.name}`;

/** Throws when the list is malformed: versions must be positive integers in strictly increasing order. */
export function validateMigrations(migrations: readonly Migration[]): void {
  let prev = 0;
  for (const m of migrations) {
    if (!Number.isInteger(m.version) || m.version <= 0) {
      throw new Error(`[db] invalid migration version: ${m.version}`);
    }
    if (m.version <= prev) {
      throw new Error(`[db] migrations out of order or duplicated at version ${m.version}`);
    }
    if (!/^[a-z0-9_]+$/.test(m.name)) throw new Error(`[db] invalid migration name: ${JSON.stringify(m.name)}`);
    prev = m.version;
  }
}

function tableExists(db: Db, name: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
}

function appliedVersions(db: Db): number[] {
  const rows = db.prepare("SELECT version FROM schema_migrations ORDER BY version").all() as Array<{ version: number }>;
  return rows.map((r) => r.version);
}

/**
 * Bring the database up to date. Each pending migration runs in its own transaction
 * together with its schema_migrations row, so a failure leaves the database at the last
 * fully applied version and the error propagates. Safe to call repeatedly, and safe when
 * several processes open the same file (each migration re-checks under the write lock).
 *
 * A legacy database (made by the old CREATE IF NOT EXISTS schema, so it has tables but no
 * schema_migrations) is adopted: 001 is idempotent and only creates the tables that build
 * lacked, existing tables and rows are kept, and 001 is recorded as applied.
 */
export function runMigrations(
  db: Db,
  migrations: readonly Migration[] = MIGRATIONS,
  opts: MigrateOptions = {},
): MigrateResult {
  validateMigrations(migrations);
  const now = opts.now ?? (() => new Date());
  const log = opts.log ?? (() => {});

  const legacy = tx(db, () => {
    if (tableExists(db, "schema_migrations")) return false;
    const hadTables =
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' LIMIT 1").get() !==
      undefined;
    db.exec(`
      CREATE TABLE schema_migrations (
        version    INTEGER PRIMARY KEY,
        name       TEXT NOT NULL,
        applied_at TEXT NOT NULL
      )
    `);
    return hadTables;
  });
  if (legacy) log("[db] legacy schema detected: adopting it as migration 001");

  const applied: number[] = [];
  const done = new Set(appliedVersions(db));
  for (const m of migrations) {
    if (done.has(m.version)) continue;
    const ran = tx(db, () => {
      // Another process may have applied it between our read and the write lock.
      if (db.prepare("SELECT 1 FROM schema_migrations WHERE version = ?").get(m.version) !== undefined) return false;
      if (typeof m.up === "string") db.exec(m.up);
      else m.up(db);
      db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)").run(
        m.version,
        m.name,
        now().toISOString(),
      );
      return true;
    });
    if (ran) {
      applied.push(m.version);
      log(`[db] migration ${label(m)} applied`);
    }
  }

  const versions = appliedVersions(db);
  const version = versions.length > 0 ? versions[versions.length - 1] : 0;
  const latestKnown = migrations.length > 0 ? migrations[migrations.length - 1].version : 0;
  if (version > latestKnown) {
    // Migrations are additive, so an older build still works: warn, do not fail.
    console.warn(`[db] database schema version ${version} is newer than this build (${latestKnown})`);
  }
  return { applied, legacy, version };
}
