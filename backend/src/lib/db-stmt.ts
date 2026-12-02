import type { DatabaseSync, StatementSync } from "node:sqlite";

/**
 * Prepared-statement cache, one Map per connection (WeakMap: dropped with the connection).
 *
 * stmt(db, sql) returns the same StatementSync for the same SQL text, skipping the
 * parse/plan step on hot paths. Use it only with constant SQL strings (never with
 * interpolated values), and do not change per-statement settings (setReadBigInts,
 * setAllowBareNamedParameters, ...) on a cached statement: every caller shares it.
 * Do not run a cached statement again while an iterate() over it is still open.
 */
const caches = new WeakMap<DatabaseSync, Map<string, StatementSync>>();

/** Safety valve against accidental dynamic SQL: a cache is reset once it reaches this size. */
export const STMT_CACHE_LIMIT = 500;

export function stmt(db: DatabaseSync, sql: string): StatementSync {
  let cache = caches.get(db);
  if (!cache) {
    cache = new Map();
    caches.set(db, cache);
  }
  let statement = cache.get(sql);
  if (!statement) {
    statement = db.prepare(sql);
    if (cache.size >= STMT_CACHE_LIMIT) cache.clear();
    cache.set(sql, statement);
  }
  return statement;
}

/** Number of cached statements for db (diagnostics/tests). */
export function stmtCacheSize(db: DatabaseSync): number {
  return caches.get(db)?.size ?? 0;
}
