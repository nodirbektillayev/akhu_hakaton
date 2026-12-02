import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { runMigrations, type MigrateOptions } from "./migrate.ts";
import { MIGRATIONS, type Migration } from "./migrations.ts";
import type { Db } from "./tx.ts";

export { tx, type Db } from "./tx.ts";
export { runMigrations, type MigrateOptions, type MigrateResult } from "./migrate.ts";
export { MIGRATIONS, type Migration } from "./migrations.ts";

export interface OpenDbOptions extends MigrateOptions {
  /** Override the migration list (tests). */
  migrations?: readonly Migration[];
}

/** Open (creating if needed) the database, set connection pragmas and apply pending migrations. */
export function openDb(path: string, opts: OpenDbOptions = {}): Db {
  const inMemory = path === ":memory:";
  if (!inMemory) mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA foreign_keys = ON;");
    if (!inMemory) db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA busy_timeout = 5000;");
    runMigrations(db, opts.migrations ?? MIGRATIONS, {
      now: opts.now,
      log: opts.log ?? (inMemory ? undefined : (msg) => console.log(msg)),
    });
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
}
