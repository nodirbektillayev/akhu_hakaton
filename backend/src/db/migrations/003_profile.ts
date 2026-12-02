// Migration 003 (profile). Owned by the profile feature. Additive SQL only.
// token_version: embedded in every JWT as `tv`. Bumping it (password change,
// "log out everywhere") invalidates every token issued before the bump.
export const MIGRATION_003_SQL = `
ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0;
`;
