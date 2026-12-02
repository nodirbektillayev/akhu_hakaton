import { Router } from "express";
import type { AppContext } from "../context.ts";
import { MIGRATIONS } from "../db/index.ts";

const LATEST_MIGRATION = MIGRATIONS.length > 0 ? MIGRATIONS[MIGRATIONS.length - 1]!.version : 0;

export interface ReadinessResult {
  ok: boolean;
  checks: { db: boolean; migrations: boolean; shuttingDown: boolean };
  schemaVersion: number | null;
}

/** DB answers `SELECT 1` and every migration this build knows about is recorded as applied. */
export function checkReadiness(ctx: AppContext, shuttingDown: boolean): ReadinessResult {
  let db = false;
  let schemaVersion: number | null = null;
  try {
    db = ctx.db.prepare("SELECT 1 AS ok").get() !== undefined;
    const row = ctx.db.prepare("SELECT MAX(version) AS v FROM schema_migrations").get() as
      | { v: number | null }
      | undefined;
    schemaVersion = row?.v ?? 0;
  } catch {
    // Closed or broken database (or schema_migrations missing): not ready.
  }
  const migrations = schemaVersion !== null && schemaVersion >= LATEST_MIGRATION;
  return {
    ok: db && migrations && !shuttingDown,
    checks: { db, migrations, shuttingDown },
    schemaVersion,
  };
}

/**
 * /api/health       legacy summary (kept as is)
 * /api/health/live  the process is up and the event loop answers (liveness)
 * /api/health/ready DB reachable + migrations applied + not draining (readiness), else 503
 * Mounted before the API rate limiter so probes are never throttled. Never cached.
 */
export function createHealthRouter(ctx: AppContext): Router {
  const router = Router();
  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  router.get("/", (_req, res) => {
    res.json({ ok: true, ai: Boolean(ctx.quizGenerator) });
  });
  router.get("/live", (_req, res) => {
    res.json({ ok: true, uptimeSec: Math.round(process.uptime()) });
  });
  router.get("/ready", (req, res) => {
    const result = checkReadiness(ctx, req.app.locals.shuttingDown === true);
    res.status(result.ok ? 200 : 503).json(result);
  });
  return router;
}
