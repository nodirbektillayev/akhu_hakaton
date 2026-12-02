import type { RequestHandler } from "express";
import type { Logger } from "../lib/logger.ts";

/** Path without the query string (it may carry tokens, e.g. /reset-password?token=...). */
function pathOnly(url: string): string {
  const q = url.indexOf("?");
  return q === -1 ? url : url.slice(0, q);
}

const HEALTH = /^\/api\/health(\/|$)/;

/**
 * One line per finished request: method, path (no query), status, duration, request id and the
 * authenticated user id. Never headers, bodies, tokens or query strings. Successful health probes
 * are skipped so container/load-balancer checks do not flood the log.
 */
export function accessLog(logger: Logger): RequestHandler {
  return (req, res, next) => {
    if (logger.format === "silent") return next();
    const start = process.hrtime.bigint();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      const path = pathOnly(req.originalUrl || req.url);
      const status = res.headersSent ? res.statusCode : 0; // 0 = client went away before a response
      if (status > 0 && status < 400 && HEALTH.test(path)) return;
      const durationMs = Math.round(Number(process.hrtime.bigint() - start) / 1e4) / 100;
      const fields = {
        reqId: req.id,
        method: req.method,
        path,
        status,
        durationMs,
        ...(req.user ? { userId: req.user.id } : {}),
      };
      if (logger.format === "json") {
        logger.info("request", fields);
      } else {
        logger.info(`${req.method} ${path} ${status} ${durationMs}ms${req.user ? ` user=${req.user.id}` : ""}`);
      }
    };
    res.on("finish", finish);
    res.on("close", finish);
    next();
  };
}
