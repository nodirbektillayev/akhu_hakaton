import type { DatabaseSync } from "node:sqlite";

export type Db = DatabaseSync;

/**
 * Run fn inside a transaction. node:sqlite has no helper, and DatabaseSync is
 * synchronous, so fn must be synchronous too (no awaits inside). Not reentrant:
 * never call tx() from inside another tx().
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
