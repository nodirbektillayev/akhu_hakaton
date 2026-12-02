import type { RequestHandler } from "express";
import type { AppContext } from "../../context.ts";
import type { Db } from "../../db/index.ts";
import { forbidden, unauthorized } from "../../lib/errors.ts";

export type UserRole = "user" | "admin";

/** Fresh read of the user's role (never trusted from the token). */
export function isAdmin(db: Db, userId: number): boolean {
  const row = db.prepare("SELECT role FROM users WHERE id = ?").get(userId) as { role: string } | undefined;
  return row?.role === "admin";
}

/** Use after requireAuth: re-reads users.role on every request, 403 unless admin. */
export function requireAdmin(ctx: AppContext): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (!isAdmin(ctx.db, req.user.id)) return next(forbidden("Bu bo'lim faqat administratorlar uchun"));
    next();
  };
}

/** Grant the admin role by username or email. Returns the user, or null if not found. */
export function grantAdmin(db: Db, login: string): { id: number; username: string; email: string } | null {
  const row = db
    .prepare("SELECT id, username, email FROM users WHERE username = ? OR email = ?")
    .get(login, login.toLowerCase()) as { id: number; username: string; email: string } | undefined;
  if (!row) return null;
  db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(row.id);
  return { id: row.id, username: row.username, email: row.email };
}
