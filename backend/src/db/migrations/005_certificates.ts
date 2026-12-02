// Migration 005 (certificates). Owned by the certificates feature. Additive SQL only.
//
// One certificate per (user, course), issued once every topic of the course is completed.
// `code` is a random, unguessable public id (see modules/certificates/service.ts): it is
// the only thing the public verify page needs, so user ids / emails are never exposed.
export const MIGRATION_005_SQL = `
CREATE TABLE IF NOT EXISTS certificates (
  id         INTEGER PRIMARY KEY,
  code       TEXT NOT NULL UNIQUE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id  INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  issued_at  TEXT NOT NULL,
  UNIQUE (user_id, course_id)
);
CREATE INDEX IF NOT EXISTS idx_certificates_course ON certificates(course_id);
`;
