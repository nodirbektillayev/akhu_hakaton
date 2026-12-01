import { Router } from "express";
import bcrypt from "bcryptjs";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { AppContext } from "../../context.ts";
import { conflict, unauthorized } from "../../lib/errors.ts";
import { getRank } from "../../lib/ranks.ts";
import { currentUser, requireAuth, signToken } from "../../middleware/auth.ts";
import { parse } from "../../middleware/validate.ts";

const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_]{3,32}$/, "3-32 ta harf, raqam yoki _"),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8, "Kamida 8 belgi").max(128),
  displayName: z.string().trim().min(1).max(64),
});

const loginSchema = z.object({
  login: z.string().trim().min(1).max(254), // username or email
  password: z.string().min(1).max(128),
});

// Constant-ish work for unknown users so login timing doesn't reveal which usernames exist.
const DUMMY_HASH = bcrypt.hashSync("dummy-password-for-timing", 10);

interface UserRow {
  id: number;
  username: string;
  email: string;
  password_hash: string;
  display_name: string;
  coins: number;
  current_streak: number;
  longest_streak: number;
  created_at: string;
}

export function publicUser(row: Omit<UserRow, "password_hash">) {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    displayName: row.display_name,
    coins: row.coins,
    rank: getRank(row.coins),
    createdAt: row.created_at,
  };
}

export function createAuthRouter(ctx: AppContext): Router {
  const router = Router();
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: () => !ctx.config.rateLimitEnabled,
    message: { error: { code: "RATE_LIMITED", message: "Juda ko'p urinish, keyinroq qayta urining" } },
  });

  router.post("/register", limiter, async (req, res) => {
    const input = parse(registerSchema, req.body);
    const exists = ctx.db
      .prepare("SELECT 1 FROM users WHERE username = ? OR email = ?")
      .get(input.username, input.email);
    if (exists) throw conflict("Bu username yoki email band");

    const hash = await bcrypt.hash(input.password, 10);
    const now = ctx.now().toISOString();
    const result = ctx.db
      .prepare(
        "INSERT INTO users (username, email, password_hash, display_name, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(input.username, input.email, hash, input.displayName, now);
    const id = Number(result.lastInsertRowid);
    const row = ctx.db.prepare("SELECT * FROM users WHERE id = ?").get(id) as unknown as UserRow;
    res.status(201).json({ token: signToken(ctx, id), user: publicUser(row) });
  });

  router.post("/login", limiter, async (req, res) => {
    const input = parse(loginSchema, req.body);
    const row = ctx.db
      .prepare("SELECT * FROM users WHERE username = ? OR email = ?")
      .get(input.login, input.login.toLowerCase()) as unknown as UserRow | undefined;
    const ok = await bcrypt.compare(input.password, row?.password_hash ?? DUMMY_HASH);
    if (!row || !ok) throw unauthorized("Login yoki parol noto'g'ri");
    res.json({ token: signToken(ctx, row.id), user: publicUser(row) });
  });

  router.get("/me", requireAuth(ctx), (req, res) => {
    const { id } = currentUser(req);
    const row = ctx.db.prepare("SELECT * FROM users WHERE id = ?").get(id) as unknown as UserRow;
    res.json({ user: publicUser(row) });
  });

  return router;
}
