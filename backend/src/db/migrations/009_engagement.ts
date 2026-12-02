// Migration 009 (engagement). Owned by the engagement (daily quests, shop, streak freeze,
// weekly league) feature. Additive SQL only.
//
// Coins: users.coins stays "lifetime earned" (it drives rank, the all-time leaderboard and
// rank achievements, so spending never lowers a rank). users.coins_spent is the running
// total spent in the shop; the spendable balance is coins - coins_spent (see lib/coins.ts).
//
// user_quests: today's 3 quests per user (generated lazily, deterministically). The
// UNIQUE keys make generation idempotent; claimed_at flips once (conditional UPDATE), so a
// quest reward is paid at most once. quest_chests: the all-3-claimed bonus, once per day.
//
// user_items: inventory (streak freezes: quantity 0..2; avatar frames: quantity 1).
// shop_purchases: one row per purchase; UNIQUE (user_id, nonce) makes a retried or
// double-clicked purchase a replay instead of a second charge.
// streak_freeze_uses: the missed day a freeze covered (PRIMARY KEY = once per day).
//
// league_weeks / league_awards: a week (key = its Monday, Tashkent) is finalized once
// (INSERT OR IGNORE on league_weeks); its top 3 get an award row + notification.
export const MIGRATION_009_SQL = `
ALTER TABLE users ADD COLUMN coins_spent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN equipped_frame TEXT;

CREATE TABLE IF NOT EXISTS user_quests (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day          TEXT NOT NULL,
  slot         INTEGER NOT NULL,
  code         TEXT NOT NULL,
  target       INTEGER NOT NULL,
  reward       INTEGER NOT NULL,
  progress     INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  claimed_at   TEXT,
  created_at   TEXT NOT NULL,
  UNIQUE (user_id, day, slot),
  UNIQUE (user_id, day, code)
);

CREATE TABLE IF NOT EXISTS quest_chests (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day        TEXT NOT NULL,
  coins      INTEGER NOT NULL,
  claimed_at TEXT NOT NULL,
  PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS user_items (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id     TEXT NOT NULL,
  quantity    INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  acquired_at TEXT NOT NULL,
  PRIMARY KEY (user_id, item_id)
);

CREATE TABLE IF NOT EXISTS shop_purchases (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id    TEXT NOT NULL,
  price      INTEGER NOT NULL,
  nonce      TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, nonce)
);

CREATE TABLE IF NOT EXISTS streak_freeze_uses (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day     TEXT NOT NULL,
  used_at TEXT NOT NULL,
  PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS league_weeks (
  week         TEXT PRIMARY KEY,
  finalized_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS league_awards (
  week       TEXT NOT NULL,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  coins      INTEGER NOT NULL,
  awarded_at TEXT NOT NULL,
  PRIMARY KEY (week, user_id)
);

CREATE INDEX IF NOT EXISTS idx_coin_tx_day ON coin_transactions(day);
`;
