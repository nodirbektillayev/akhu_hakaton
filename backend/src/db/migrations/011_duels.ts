// Migration 011 (duels). Owned by the live PvP duels feature. Additive SQL only.
//
// duels: one row per finished live duel between two learners (matches in progress live in
// the server's memory only). Coins paid to each player are stored on the row, so the daily
// "same pair rewarded at most twice" rule is a query on this table; the per-user daily cap
// is counted from coin_transactions (reason 'duel_win').
// end_reason: completed = all rounds played; forfeit = forfeit_user_id left or gave up;
// abandoned = both players disconnected (no winner, no coins).
export const MIGRATION_011_SQL = `
CREATE TABLE IF NOT EXISTS duels (
  id              INTEGER PRIMARY KEY,
  topic_id        INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  mode            TEXT NOT NULL CHECK (mode IN ('queue', 'challenge')),
  player1_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  player2_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  player1_score   INTEGER NOT NULL DEFAULT 0,
  player2_score   INTEGER NOT NULL DEFAULT 0,
  player1_correct INTEGER NOT NULL DEFAULT 0,
  player2_correct INTEGER NOT NULL DEFAULT 0,
  player1_coins   INTEGER NOT NULL DEFAULT 0,
  player2_coins   INTEGER NOT NULL DEFAULT 0,
  winner_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,  -- NULL = draw / abandoned
  end_reason      TEXT NOT NULL CHECK (end_reason IN ('completed', 'forfeit', 'abandoned')),
  forfeit_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  rounds_played   INTEGER NOT NULL DEFAULT 0,
  rounds_json     TEXT NOT NULL DEFAULT '[]',
  day             TEXT NOT NULL,                                     -- Tashkent day of ended_at
  started_at      TEXT NOT NULL,
  ended_at        TEXT NOT NULL,
  CHECK (player1_id <> player2_id)
);
CREATE INDEX IF NOT EXISTS idx_duels_player1 ON duels(player1_id, id);
CREATE INDEX IF NOT EXISTS idx_duels_player2 ON duels(player2_id, id);
CREATE INDEX IF NOT EXISTS idx_duels_day ON duels(day);
`;
