import type { RequestHandler } from "express";
import jwt from "jsonwebtoken";
import type { AppContext } from "../context.ts";
import { unauthorized } from "../lib/errors.ts";

export interface AuthUser {
  id: number;
  username: string;
  displayName: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function signToken(ctx: AppContext, userId: number): string {
  return jwt.sign({ sub: String(userId) }, ctx.config.jwtSecret, {
    algorithm: "HS256",
    expiresIn: ctx.config.jwtExpiresIn as jwt.SignOptions["expiresIn"],
  });
}

/** Verify a JWT and load the user. Returns null for any invalid/expired token or deleted user. */
export function verifyToken(ctx: AppContext, token: string | undefined): AuthUser | null {
  return verifyTokenWithExp(ctx, token)?.user ?? null;
}

/**
 * Like verifyToken, but also returns the token's `exp` (seconds since epoch, null if
 * the token has none) so long-lived connections can enforce expiry themselves.
 */
export function verifyTokenWithExp(
  ctx: AppContext,
  token: string | undefined,
): { user: AuthUser; exp: number | null } | null {
  if (!token) return null;
  let payload: jwt.JwtPayload | string;
  try {
    payload = jwt.verify(token, ctx.config.jwtSecret, { algorithms: ["HS256"] });
  } catch {
    return null;
  }
  if (typeof payload === "string" || !payload.sub) return null;
  const id = Number(payload.sub);
  if (!Number.isInteger(id)) return null;
  const row = ctx.db
    .prepare("SELECT id, username, display_name FROM users WHERE id = ?")
    .get(id) as { id: number; username: string; display_name: string } | undefined;
  if (!row) return null;
  return {
    user: { id: row.id, username: row.username, displayName: row.display_name },
    exp: typeof payload.exp === "number" ? payload.exp : null,
  };
}

export function requireAuth(ctx: AppContext): RequestHandler {
  return (req, _res, next) => {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
    const user = verifyToken(ctx, token);
    if (!user) return next(unauthorized());
    req.user = user;
    next();
  };
}

/** Use after requireAuth: returns the authenticated user or throws 401. */
export function currentUser(req: Express.Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
