// All timestamps are ISO-8601 UTC strings produced by the app (ctx.now()).
// "day" columns are YYYY-MM-DD in Asia/Tashkent (see lib/time.ts).
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id                INTEGER PRIMARY KEY,
  username          TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email             TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash     TEXT NOT NULL,
  display_name      TEXT NOT NULL,
  coins             INTEGER NOT NULL DEFAULT 0,      -- lifetime earned, drives rank
  current_streak    INTEGER NOT NULL DEFAULT 0,
  longest_streak    INTEGER NOT NULL DEFAULT 0,
  last_streak_day   TEXT,                            -- last day the daily goal was reached
  last_heartbeat_at TEXT,
  created_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS courses (
  id          INTEGER PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  title       TEXT NOT NULL,
  description TEXT NOT NULL,
  level       TEXT NOT NULL DEFAULT 'beginner',
  cover_url   TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS topics (
  id                 INTEGER PRIMARY KEY,
  course_id          INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  position           INTEGER NOT NULL,
  title              TEXT NOT NULL,
  video_url          TEXT NOT NULL,
  summary            TEXT NOT NULL,                  -- short text explanation under the video
  duration_sec       INTEGER NOT NULL DEFAULT 0,
  fallback_quiz_json TEXT,                           -- static questions used when AI is unavailable
  UNIQUE (course_id, position)
);

CREATE TABLE IF NOT EXISTS enrollments (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id   INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  enrolled_at TEXT NOT NULL,
  PRIMARY KEY (user_id, course_id)
);

CREATE TABLE IF NOT EXISTS topic_progress (
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic_id     INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  best_score   INTEGER NOT NULL DEFAULT 0,           -- percent 0..100
  completed_at TEXT,                                 -- set when best_score >= pass mark
  PRIMARY KEY (user_id, topic_id)
);

-- One cached AI-generated quiz per topic. questions_json contains answers: never send it raw.
CREATE TABLE IF NOT EXISTS quizzes (
  topic_id       INTEGER PRIMARY KEY REFERENCES topics(id) ON DELETE CASCADE,
  questions_json TEXT NOT NULL,
  source         TEXT NOT NULL CHECK (source IN ('ai', 'fallback')),
  created_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quiz_attempts (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic_id   INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  correct    INTEGER NOT NULL,
  total      INTEGER NOT NULL,
  score      INTEGER NOT NULL,                       -- percent
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quiz_attempts_user ON quiz_attempts(user_id, created_at);

CREATE TABLE IF NOT EXISTS daily_activity (
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day             TEXT NOT NULL,
  active_seconds  INTEGER NOT NULL DEFAULT 0,
  goal_reached_at TEXT,
  PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS coin_transactions (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount     INTEGER NOT NULL,
  reason     TEXT NOT NULL,
  day        TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_coin_tx_user_day ON coin_transactions(user_id, day);

CREATE TABLE IF NOT EXISTS channels (
  id          INTEGER PRIMARY KEY,
  course_id   INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  position    INTEGER NOT NULL DEFAULT 0,
  UNIQUE (course_id, name)
);

CREATE TABLE IF NOT EXISTS messages (
  id          INTEGER PRIMARY KEY,
  channel_id  INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body        TEXT NOT NULL,
  reply_to_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL,
  edited_at   TEXT,
  deleted_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel_id, id);
`;
