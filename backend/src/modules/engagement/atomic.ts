import { tx, type Db } from "../../db/index.ts";

let savepointSeq = 0;

/** Run fn atomically: a SAVEPOINT inside an already open transaction, else its own tx(). */
export function atomic<T>(db: Db, fn: () => T): T {
  if (!db.isTransaction) return tx(db, fn);
  const name = `eng_${++savepointSeq}`;
  db.exec(`SAVEPOINT ${name}`);
  try {
    const result = fn();
    db.exec(`RELEASE ${name}`);
    return result;
  } catch (err) {
    try {
      db.exec(`ROLLBACK TO ${name}`);
      db.exec(`RELEASE ${name}`);
    } catch (rollbackErr) {
      console.error("[engagement] savepoint rollback failed:", rollbackErr);
    }
    throw err;
  }
}
