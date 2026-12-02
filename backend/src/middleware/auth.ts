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

/** The user's current users.token_version (0 if the user does not exist). */
export function currentTokenVersion(ctx: AppContext, userId: number): number {
  const row = ctx.db.prepare("SELECT token_version FROM users WHERE id = ?").get(userId) as
    | { token_version: number }
    | undefined;
  return row?.token_version ?? 0;
}

/**
 * Sign a session JWT. The payload carries `tv` (users.token_version): bumping the
 * user's token_version invalidates every token signed before the bump. Pass
 * `tokenVersion` when it is already known (e.g. right after bumping it); otherwise
 * it is read from the database.
 */
export function signToken(ctx: AppContext, userId: number, tokenVersion?: number): string {
  const tv = tokenVersion ?? currentTokenVersion(ctx, userId);
  return jwt.sign({ sub: String(userId), tv }, ctx.config.jwtSecret, {
    algorithm: "HS256",
    expiresIn: ctx.config.jwtExpiresIn as jwt.SignOptions["expiresIn"],
  });
}

/** Verify a JWT and load the user. Returns null for any invalid/expired/revoked (stale `tv`) token or deleted user. */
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
): { user: AuthUser; exp: number | null; tv: number } | null {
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
  // Tokens issued before token versions existed have no `tv`: treat them as version 0,
  // so they keep working until the user's first bump (password change / logout-all).
  const tv = payload.tv === undefined ? 0 : payload.tv;
  if (typeof tv !== "number" || !Number.isInteger(tv)) return null;
  const row = ctx.db
    .prepare("SELECT id, username, display_name, token_version FROM users WHERE id = ?")
    .get(id) as { id: number; username: string; display_name: string; token_version: number } | undefined;
  if (!row || row.token_version !== tv) return null;
  return {
    user: { id: row.id, username: row.username, displayName: row.display_name },
    exp: typeof payload.exp === "number" ? payload.exp : null,
    tv,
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
