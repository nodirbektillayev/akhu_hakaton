import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

declare global {
  namespace Express {
    interface Request {
      /** Correlation id: the caller's X-Request-Id when it is a short safe token, else a fresh UUID. */
      id?: string;
    }
  }
}

export const REQUEST_ID_HEADER = "X-Request-Id";

/** Letters, digits and . _ : - only, 1..64 chars: safe to echo in headers and log lines. */
const SAFE_ID = /^[A-Za-z0-9._:-]{1,64}$/;

export function sanitizeRequestId(raw: unknown): string | null {
  return typeof raw === "string" && SAFE_ID.test(raw) ? raw : null;
}

export const requestId: RequestHandler = (req, res, next) => {
  const id = sanitizeRequestId(req.get(REQUEST_ID_HEADER)) ?? randomUUID();
  req.id = id;
  res.setHeader(REQUEST_ID_HEADER, id);
  next();
};
