import type { ErrorRequestHandler, RequestHandler } from "express";
import { HttpError } from "../lib/errors.ts";

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: "NOT_FOUND", message: "Endpoint topilmadi" } });
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({
      error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
    });
    return;
  }
  // body-parser errors (malformed JSON, too large)
  if (err && typeof err === "object" && "type" in err && typeof err.status === "number") {
    const status = err.status as number;
    res.status(status).json({
      error: { code: status === 413 ? "PAYLOAD_TOO_LARGE" : "BAD_REQUEST", message: "So'rov noto'g'ri" },
    });
    return;
  }
  console.error(err);
  // Never leak internals to the client.
  res.status(500).json({ error: { code: "INTERNAL", message: "Serverda xatolik" } });
};
