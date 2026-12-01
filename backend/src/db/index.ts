import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { SCHEMA_SQL } from "./schema.ts";

export type Db = DatabaseSync;

export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON;");
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA_SQL);
  return db;
}

/**
 * Run fn inside a transaction. node:sqlite has no helper, and DatabaseSync is
 * synchronous, so fn must be synchronous too (no awaits inside).
 */
export function tx<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    // SQLite may already have rolled back (or fn ended the transaction itself);
    // a failing ROLLBACK must never replace the error that caused it.
    if (db.isTransaction) {
      try {
        db.exec("ROLLBACK");
      } catch (rollbackErr) {
        console.error("[db] ROLLBACK failed:", rollbackErr);
      }
    }
    throw err;
  }
}
