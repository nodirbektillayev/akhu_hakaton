import { Router } from "express";
import bcrypt from "bcryptjs";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { AppContext } from "../../context.ts";
import { HttpError, conflict, unauthorized } from "../../lib/errors.ts";
import { rateLimited, sharedLimiter } from "../../lib/rate-limit.ts";
import { getRank } from "../../lib/ranks.ts";
import { currentUser, requireAuth, signToken } from "../../middleware/auth.ts";
import { parse } from "../../middleware/validate.ts";
import { upsertGoogleUser } from "./google.ts";
import {
  FORGOT_PASSWORD_MESSAGE,
  RESET_LIMITS,
  forgotPasswordSchema,
  requestPasswordReset,
  resetPassword,
  resetPasswordSchema,
} from "./password-reset.ts";

const googleSchema = z.object({ credential: z.string().min(20).max(4096) });

const BCRYPT_MAX_BYTES = 72;

/** SQLITE_CONSTRAINT_UNIQUE: node:sqlite errors expose it as `errcode`. */
const SQLITE_CONSTRAINT_UNIQUE = 2067;

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { errcode?: unknown }).errcode === SQLITE_CONSTRAINT_UNIQUE
  );
}

const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_]{3,32}$/, "3-32 ta harf, raqam yoki _"),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z
    .string()
    .min(8, "Kamida 8 belgi")
    .max(128)
    // bcrypt only uses the first 72 bytes; longer passwords would be silently truncated.
    .refine((p) => Buffer.byteLength(p, "utf8") <= BCRYPT_MAX_BYTES, "Parol juda uzun (ko'pi bilan 72 bayt)"),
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
  /** Added by migration 008; "user" | "admin". */
  role?: string;
  /** Added by migration 009: coins spent in the shop. `coins` stays lifetime-earned (rank). */
  coins_spent?: number;
}

/** Lower-cased, trimmed login (username or email) used as the per-account limiter key. */
function loginKey(body: unknown): string {
  const login = (body as { login?: unknown } | undefined)?.login;
  return typeof login === "string" ? login.trim().toLowerCase().slice(0, 254) : "";
}

export function publicUser(row: Omit<UserRow, "password_hash">) {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    displayName: row.display_name,
    coins: row.coins,
    /** Spendable wallet balance (lifetime coins minus shop spending). */
    balance: row.coins - (row.coins_spent ?? 0),
    rank: getRank(row.coins),
    createdAt: row.created_at,
    role: row.role === "admin" ? ("admin" as const) : ("user" as const),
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
  // Per-account limit on failed logins, so rotating IPs can't brute-force one account.
  const accountLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => `login:${loginKey(req.body)}`,
    skip: (req) => !ctx.config.rateLimitEnabled || loginKey(req.body) === "",
    message: {
      error: { code: "RATE_LIMITED", message: "Bu akkauntga juda ko'p urinish bo'ldi, keyinroq qayta urining" },
    },
  });

  router.post("/register", limiter, async (req, res) => {
    const input = parse(registerSchema, req.body);
    const exists = ctx.db
      .prepare("SELECT 1 FROM users WHERE username = ? OR email = ?")
      .get(input.username, input.email);
    if (exists) throw conflict("Bu username yoki email band");

    const hash = await bcrypt.hash(input.password, 10);
    const now = ctx.now().toISOString();
    let result;
    try {
      result = ctx.db
        .prepare(
          "INSERT INTO users (username, email, password_hash, display_name, created_at) VALUES (?, ?, ?, ?, ?)",
        )
        .run(input.username, input.email, hash, input.displayName, now);
    } catch (err) {
      // A concurrent registration took the name between the check above and the insert.
      if (isUniqueViolation(err)) throw conflict("Bu username yoki email band");
      throw err;
    }
    const id = Number(result.lastInsertRowid);
    const row = ctx.db.prepare("SELECT * FROM users WHERE id = ?").get(id) as unknown as UserRow;
    res.status(201).json({ token: signToken(ctx, id), user: publicUser(row) });
  });

  router.post("/login", limiter, accountLimiter, async (req, res) => {
    const input = parse(loginSchema, req.body);
    const row = ctx.db
      .prepare("SELECT * FROM users WHERE username = ? OR email = ?")
      .get(input.login, input.login.toLowerCase()) as unknown as UserRow | undefined;
    // Google-only accounts have an empty password_hash: compare against the dummy so they
    // can't log in with a password and the timing matches an unknown user.
    const hash = row?.password_hash ? row.password_hash : DUMMY_HASH;
    const ok = await bcrypt.compare(input.password, hash);
    if (!row || !row.password_hash || !ok) throw unauthorized("Login yoki parol noto'g'ri");
    res.json({ token: signToken(ctx, row.id), user: publicUser(row) });
  });

  /** Public: tells the frontend whether to show "Google bilan kirish". */
  router.get("/config", (_req, res) => {
    res.json({ googleClientId: ctx.config.google.clientId });
  });

  /** Sign in / sign up with a Google ID token (from Google Identity Services). */
  router.post("/google", limiter, async (req, res) => {
    const verifier = ctx.googleVerifier;
    if (!verifier) {
      throw new HttpError(503, "GOOGLE_DISABLED", "Google bilan kirish hozircha sozlanmagan");
    }
    const { credential } = parse(googleSchema, req.body);
    let identity;
    try {
      identity = await verifier(credential);
    } catch {
      throw unauthorized("Google tokeni yaroqsiz yoki muddati o'tgan");
    }
    if (!identity.emailVerified) throw unauthorized("Google akkauntidagi email tasdiqlanmagan");
    const id = upsertGoogleUser(ctx, identity);
    const row = ctx.db.prepare("SELECT * FROM users WHERE id = ?").get(id) as unknown as UserRow;
    res.json({ token: signToken(ctx, id), user: publicUser(row) });
  });

  /** Always the same 200 answer, whether or not the email has an account. */
  router.post("/forgot-password", (req, res) => {
    if (!sharedLimiter(ctx, "reset:forgot-ip", RESET_LIMITS.forgotIp).tryHit(req.ip ?? "unknown")) {
      throw rateLimited("Juda ko'p urinish, 15 daqiqadan keyin qayta urining");
    }
    const { email } = parse(forgotPasswordSchema, req.body);
    if (!sharedLimiter(ctx, "reset:forgot-email", RESET_LIMITS.forgotEmail).tryHit(email)) {
      throw rateLimited("Bu email uchun juda ko'p so'rov yuborildi, keyinroq qayta urining");
    }
    requestPasswordReset(ctx, email);
    res.json({ ok: true, message: FORGOT_PASSWORD_MESSAGE });
  });

  /** Set a new password with an emailed token; signs the user in like /login. */
  router.post("/reset-password", async (req, res) => {
    if (!sharedLimiter(ctx, "reset:reset-ip", RESET_LIMITS.resetIp).tryHit(req.ip ?? "unknown")) {
      throw rateLimited("Juda ko'p urinish, 15 daqiqadan keyin qayta urining");
    }
    const input = parse(resetPasswordSchema, req.body);
    res.json(await resetPassword(ctx, input));
  });

  router.get("/me", requireAuth(ctx), (req, res) => {
    const { id } = currentUser(req);
    const row = ctx.db.prepare("SELECT * FROM users WHERE id = ?").get(id) as unknown as UserRow;
    res.json({ user: publicUser(row) });
  });

  return router;
}
