import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { AppContext } from "../../context.ts";
import { tx } from "../../db/tx.ts";
import { HttpError } from "../../lib/errors.ts";
import type { Window } from "../../lib/rate-limit.ts";
import { signToken } from "../../middleware/auth.ts";
import { publicUser } from "./routes.ts";

/** How long an emailed reset link stays valid. */
export const RESET_TOKEN_TTL_MS = 30 * 60_000;

/** bcrypt only uses the first 72 bytes; same rule as registration. */
const BCRYPT_MAX_BYTES = 72;

/** Same answer for every email (registered or not): no account enumeration. */
export const FORGOT_PASSWORD_MESSAGE =
  "Agar bu email ro'yxatdan o'tgan bo'lsa, parolni tiklash havolasi yuborildi. Pochtangizni tekshiring.";

export const INVALID_RESET_TOKEN_MESSAGE =
  "Havola yaroqsiz yoki muddati o'tgan. Yangi havola so'rang.";

/** Rate limits (sliding windows, ctx clock) for the two public endpoints. */
export const RESET_LIMITS = {
  /** Forgot-password requests from one IP. */
  forgotIp: [{ limit: 10, windowMs: 15 * 60_000 }],
  /** Emails sent to one address: stops mail-bombing a victim from rotating IPs. */
  forgotEmail: [
    { limit: 3, windowMs: 15 * 60_000 },
    { limit: 10, windowMs: 24 * 60 * 60_000 },
  ],
  /** Reset attempts from one IP (tokens are 256-bit, this only caps wasted bcrypt work). */
  resetIp: [{ limit: 20, windowMs: 15 * 60_000 }],
} satisfies Record<string, Window[]>;

export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email("Email noto'g'ri ko'rinishda").max(254),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(20, "Havola yaroqsiz").max(200, "Havola yaroqsiz"),
  newPassword: z
    .string()
    .min(8, "Kamida 8 belgi")
    .max(128, "Parol juda uzun (ko'pi bilan 72 bayt)")
    .refine((p) => Buffer.byteLength(p, "utf8") <= BCRYPT_MAX_BYTES, "Parol juda uzun (ko'pi bilan 72 bayt)"),
});

/** SHA-256 (hex) of a raw token: the only form that is ever stored. */
export function hashResetToken(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

const invalidToken = () =>
  new HttpError(400, "INVALID_RESET_TOKEN", INVALID_RESET_TOKEN_MESSAGE, [
    { path: "token", message: INVALID_RESET_TOKEN_MESSAGE },
  ]);

interface UserRow {
  id: number;
  username: string;
  email: string;
  password_hash: string;
  display_name: string;
  coins: number;
  current_streak: number;
  longest_streak: number;
  token_version: number;
  created_at: string;
}

function resetLink(ctx: AppContext, rawToken: string): string {
  return `${ctx.config.publicUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
}

function mailText(displayName: string, link: string): string {
  return [
    `Salom, ${displayName}!`,
    "",
    "Bilim hisobingiz uchun parolni tiklash so'raldi. Yangi parol o'rnatish uchun quyidagi havolani oching (havola 30 daqiqa amal qiladi va faqat bir marta ishlatiladi):",
    "",
    link,
    "",
    "Agar buni siz so'ramagan bo'lsangiz, bu xatni e'tiborsiz qoldiring: parolingiz o'zgarmaydi.",
    "",
    "Bilim jamoasi",
  ].join("\n");
}

/**
 * Deliver the link without making the HTTP response wait for it, so the response time
 * does not reveal whether the email belongs to an account. Never throws.
 */
function deliver(ctx: AppContext, to: string, displayName: string, rawToken: string): void {
  const link = resetLink(ctx, rawToken);
  if (!ctx.mailer) {
    if (ctx.config.env === "production") {
      console.warn("[password-reset] mail transport is not configured: reset link was not sent");
    } else {
      console.log(`[password-reset] ${to}: ${link}`);
    }
    return;
  }
  try {
    ctx
      .mailer({ to, subject: "Bilim: parolni tiklash", text: mailText(displayName, link) })
      .catch((err: unknown) => console.error("[password-reset] sending mail failed:", errorText(err)));
  } catch (err) {
    console.error("[password-reset] sending mail failed:", errorText(err));
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Handle a "forgot password" request. For an existing account: issue a new token
 * (replacing any older unused ones) and email the link. Unknown emails do nothing.
 * The caller always answers with the same generic message.
 */
export function requestPasswordReset(ctx: AppContext, email: string): void {
  const user = ctx.db.prepare("SELECT id, email, display_name FROM users WHERE email = ?").get(email) as
    | { id: number; email: string; display_name: string }
    | undefined;
  if (!user) return;

  const raw = randomBytes(32).toString("base64url");
  const now = ctx.now();
  tx(ctx.db, () => {
    // Older links stop working once a new one is requested; expired/used rows are pruned.
    ctx.db
      .prepare("DELETE FROM password_resets WHERE user_id = ? AND (used_at IS NULL OR expires_at <= ?)")
      .run(user.id, now.toISOString());
    ctx.db
      .prepare("INSERT INTO password_resets (user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?)")
      .run(user.id, hashResetToken(raw), now.toISOString(), new Date(now.getTime() + RESET_TOKEN_TTL_MS).toISOString());
  });
  deliver(ctx, user.email, user.display_name, raw);
}

/**
 * Set a new password with a reset token. Single-use: the token is consumed with a
 * conditional UPDATE inside the same transaction as the password change, so two
 * concurrent requests with one token can't both succeed. Bumps token_version (every
 * existing session is revoked) and returns a fresh session like /auth/login.
 */
export async function resetPassword(
  ctx: AppContext,
  input: z.infer<typeof resetPasswordSchema>,
): Promise<{ token: string; user: ReturnType<typeof publicUser> }> {
  const tokenHash = hashResetToken(input.token);
  // Cheap pre-check so garbage tokens don't cost a bcrypt hash.
  const pending = ctx.db
    .prepare("SELECT 1 FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?")
    .get(tokenHash, ctx.now().toISOString());
  if (!pending) throw invalidToken();

  const newHash = await bcrypt.hash(input.newPassword, 10);

  const { userId, tokenVersion } = tx(ctx.db, () => {
    const now = ctx.now().toISOString();
    const consumed = ctx.db
      .prepare(
        `UPDATE password_resets SET used_at = ?
          WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING user_id`,
      )
      .get(now, tokenHash, now) as { user_id: number } | undefined;
    if (!consumed) throw invalidToken();
    // Any other outstanding link for this account is void now too.
    ctx.db
      .prepare("UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL")
      .run(now, consumed.user_id);
    const row = ctx.db
      .prepare(
        "UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ? RETURNING token_version",
      )
      .get(newHash, consumed.user_id) as { token_version: number } | undefined;
    if (!row) throw invalidToken(); // user deleted in between (FK cascade makes this near-impossible)
    return { userId: consumed.user_id, tokenVersion: row.token_version };
  });

  try {
    ctx.bus.emit("session:revoked", { userId, tokenVersion });
  } catch (err) {
    console.error("[password-reset] session:revoked publish failed:", err);
  }
  const user = ctx.db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as unknown as UserRow;
  return { token: signToken(ctx, userId, tokenVersion), user: publicUser(user) };
}
