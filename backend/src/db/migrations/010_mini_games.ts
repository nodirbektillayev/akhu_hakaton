// Migration 010 (mini_games). Owned by the mini games (memory, speed round) feature. Additive SQL only.
//
// game_sessions: one row per play of a mini game. state_json holds the server-only game
// state (memory: which card pairs with which; speed: the questions WITH answers) and is
// never sent raw. Scores are computed by the server from its own clock and that state.
// At most one active session per (user, game): starting a new one abandons the old one.
// day = Tashkent day the session started; ended_day = Tashkent day it was finished
// (leaderboards and "plays today" use ended_day).
export const MIGRATION_010_SQL = `
CREATE TABLE game_sessions (
  id            INTEGER PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game          TEXT NOT NULL CHECK (game IN ('memory', 'speed')),
  course_id     INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  status        TEXT NOT NULL CHECK (status IN ('active', 'finished', 'expired', 'abandoned')),
  state_json    TEXT NOT NULL,
  score         INTEGER NOT NULL DEFAULT 0,
  coins_awarded INTEGER NOT NULL DEFAULT 0,
  day           TEXT NOT NULL,
  started_at    TEXT NOT NULL,
  expires_at    TEXT NOT NULL,
  ended_at      TEXT,
  ended_day     TEXT
);
CREATE UNIQUE INDEX ux_game_sessions_active ON game_sessions(user_id, game) WHERE status = 'active';
CREATE INDEX idx_game_sessions_user ON game_sessions(user_id, game, status, ended_day);
CREATE INDEX idx_game_sessions_board ON game_sessions(game, status, ended_day);
`;
