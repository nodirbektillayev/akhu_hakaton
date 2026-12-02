import type { ErrorRequestHandler, RequestHandler } from "express";
import { HttpError } from "../lib/errors.ts";
import { loggerFrom } from "../lib/logger.ts";

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: "NOT_FOUND", message: "Endpoint topilmadi" } });
};

/** A numeric err.status / err.statusCode in 400..499, else null. */
function clientErrorStatus(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const e = err as { status?: unknown; statusCode?: unknown };
  const raw = typeof e.status === "number" ? e.status : e.statusCode;
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 400 && raw <= 499 ? raw : null;
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({
      error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
    });
    return;
  }
  // Client errors raised by Express/body-parser/router (malformed JSON, too large,
  // bad URL encoding such as /api/courses/%E0, ...): expected, so not logged.
  const status = clientErrorStatus(err);
  if (status !== null) {
    res.status(status).json({
      error: { code: status === 413 ? "PAYLOAD_TOO_LARGE" : "BAD_REQUEST", message: "So'rov noto'g'ri" },
    });
    return;
  }
  loggerFrom(req.app.locals).error("unhandled error", {
    reqId: req.id,
    method: req.method,
    path: req.originalUrl.split("?")[0],
    ...(req.user ? { userId: req.user.id } : {}),
    err,
  });
  // Never leak internals to the client; the request id lets support find the log line.
  res.status(500).json({
    error: { code: "INTERNAL", message: "Serverda xatolik", ...(req.id ? { requestId: req.id } : {}) },
  });
};
