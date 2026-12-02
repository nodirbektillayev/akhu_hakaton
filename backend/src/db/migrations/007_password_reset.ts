// Migration 007 (password reset). Owned by the password-reset feature. Additive SQL only.
//
// One row per "forgot password" request. Only the SHA-256 of the emailed token is stored
// (token_hash), never the raw token, so a leaked database can't be used to reset
// passwords. A token is valid while used_at IS NULL and expires_at > now (30 minutes).
export const MIGRATION_007_SQL = `
CREATE TABLE IF NOT EXISTS password_resets (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);
`;
