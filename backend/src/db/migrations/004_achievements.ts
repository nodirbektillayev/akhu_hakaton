// Migration 004 (achievements + notifications). Owned by the achievements feature. Additive SQL only.
//
// user_achievements: one row per unlocked achievement; the primary key makes unlocking
// idempotent (INSERT OR IGNORE), so the reward is paid at most once.
// notifications: per-user inbox (achievement unlocks, ...). read_at NULL = unread.
export const MIGRATION_004_SQL = `
CREATE TABLE IF NOT EXISTS user_achievements (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code        TEXT NOT NULL,
  unlocked_at TEXT NOT NULL,
  PRIMARY KEY (user_id, code)
);

CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  link       TEXT,
  created_at TEXT NOT NULL,
  read_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, id);
CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications(user_id) WHERE read_at IS NULL;
`;
