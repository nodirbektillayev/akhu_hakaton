import { OAuth2Client } from "google-auth-library";
import type { AppContext, GoogleIdentity, GoogleVerifier } from "../../context.ts";
import { tx } from "../../db/index.ts";
import { conflict } from "../../lib/errors.ts";

/** Real verifier: checks the ID token's signature, audience (our client ID), issuer and expiry. */
export function createGoogleVerifier(clientId: string): GoogleVerifier {
  const client = new OAuth2Client(clientId);
  return async (idToken) => {
    const ticket = await client.verifyIdToken({ idToken, audience: clientId });
    const p = ticket.getPayload();
    if (!p?.sub || !p.email) throw new Error("Google token has no subject/email");
    return { sub: p.sub, email: p.email.toLowerCase(), emailVerified: p.email_verified === true, name: p.name ?? null };
  };
}

interface UserIdRow {
  id: number;
  google_sub: string | null;
}

/** "Ali Valiyev" / "ali.valiyev@gmail.com" -> a free username like "ali_valiyev" or "ali_valiyev2". */
function uniqueUsername(ctx: AppContext, email: string): string {
  const base =
    email
      .split("@")[0]
      .replace(/[^a-zA-Z0-9_]/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 24) || "user";
  const padded = base.length >= 3 ? base : `${base}_user`;
  const taken = ctx.db.prepare("SELECT 1 FROM users WHERE username = ?");
  if (!taken.get(padded)) return padded;
  for (let i = 2; i < 10_000; i++) {
    const candidate = `${padded}${i}`.slice(0, 32);
    if (!taken.get(candidate)) return candidate;
  }
  return `${padded.slice(0, 20)}_${Date.now().toString(36)}`;
}

/**
 * Find or create the local user for a verified Google identity.
 * 1. Known google_sub -> that user.
 * 2. Same (verified) email as an existing account -> link Google to it.
 * 3. Otherwise create a Google-only account (no password).
 */
export function upsertGoogleUser(ctx: AppContext, g: GoogleIdentity): number {
  return tx(ctx.db, () => {
    const bySub = ctx.db.prepare("SELECT id, google_sub FROM users WHERE google_sub = ?").get(g.sub) as
      | UserIdRow
      | undefined;
    if (bySub) return bySub.id;

    const byEmail = ctx.db.prepare("SELECT id, google_sub FROM users WHERE email = ?").get(g.email) as
      | UserIdRow
      | undefined;
    if (byEmail) {
      if (byEmail.google_sub && byEmail.google_sub !== g.sub) {
        throw conflict("Bu email boshqa Google akkauntga bog'langan");
      }
      // The email is verified by Google, so it is safe to attach this Google account.
      ctx.db.prepare("UPDATE users SET google_sub = ? WHERE id = ?").run(g.sub, byEmail.id);
      return byEmail.id;
    }

    const displayName = (g.name?.trim() || g.email.split("@")[0]).slice(0, 64);
    const result = ctx.db
      .prepare(
        "INSERT INTO users (username, email, password_hash, display_name, google_sub, created_at) VALUES (?, ?, '', ?, ?, ?)",
      )
      .run(uniqueUsername(ctx, g.email), g.email, displayName, g.sub, ctx.now().toISOString());
    return Number(result.lastInsertRowid);
  });
}
