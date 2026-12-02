import { randomBytes } from "node:crypto";
import type { Db } from "../../db/index.ts";
import { stmt } from "../../lib/db-stmt.ts";

/**
 * Certificate codes: 12 characters from a 32-symbol alphabet without look-alikes
 * (no I/O/0/1), i.e. 60 random bits. 256 is a multiple of 32, so `byte & 31` is uniform.
 */
export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 12;
export const CODE_PATTERN = /^[A-HJ-NP-Z2-9]{12}$/;

export function generateCertificateCode(): string {
  const bytes = randomBytes(CODE_LENGTH);
  let code = "";
  for (const b of bytes) code += CODE_ALPHABET[b & 31];
  return code;
}

export interface CourseCompletion {
  courseId: number;
  title: string;
  topicCount: number;
  completedTopics: number;
  /** True only for a course with at least one topic, all of them completed. */
  complete: boolean;
}

/**
 * Completion uses the same rule as course progress: a topic counts once its
 * topic_progress.completed_at is set. Progress survives unenroll, so eligibility does too.
 * Returns null when the course does not exist.
 */
export function courseCompletion(db: Db, userId: number, courseId: number): CourseCompletion | null {
  const row = stmt(
    db,
    `SELECT c.id, c.title,
            (SELECT COUNT(*) FROM topics t WHERE t.course_id = c.id) AS topic_count,
            (SELECT COUNT(*) FROM topic_progress tp JOIN topics t ON t.id = tp.topic_id
              WHERE t.course_id = c.id AND tp.user_id = ? AND tp.completed_at IS NOT NULL) AS completed
       FROM courses c WHERE c.id = ?`,
  ).get(userId, courseId) as { id: number; title: string; topic_count: number; completed: number } | undefined;
  if (!row) return null;
  return {
    courseId: row.id,
    title: row.title,
    topicCount: row.topic_count,
    completedTopics: row.completed,
    complete: row.topic_count > 0 && row.completed >= row.topic_count,
  };
}

/** Owner view (the recipient's own certificate). */
export interface OwnCertificate {
  code: string;
  issuedAt: string;
  course: { id: number; title: string };
  recipient: { displayName: string };
  /** Path of the public verify page (the client prefixes its own origin). */
  verifyUrl: string;
}

/** Public view: no user id, email or internal course id. */
export interface PublicCertificate {
  code: string;
  issuedAt: string;
  course: { title: string };
  recipient: { displayName: string };
}

interface CertRow {
  code: string;
  issued_at: string;
  course_id: number;
  course_title: string;
  display_name: string;
}

const CERT_SELECT = `
  SELECT cert.code, cert.issued_at, cert.course_id, c.title AS course_title, u.display_name
    FROM certificates cert
    JOIN courses c ON c.id = cert.course_id
    JOIN users u ON u.id = cert.user_id`;

export const verifyPath = (code: string) => `/verify/${code}`;

function toOwn(r: CertRow): OwnCertificate {
  return {
    code: r.code,
    issuedAt: r.issued_at,
    course: { id: r.course_id, title: r.course_title },
    recipient: { displayName: r.display_name },
    verifyUrl: verifyPath(r.code),
  };
}

export function getOwnCertificate(db: Db, userId: number, courseId: number): OwnCertificate | null {
  const row = stmt(db, `${CERT_SELECT} WHERE cert.user_id = ? AND cert.course_id = ?`).get(userId, courseId) as
    | CertRow
    | undefined;
  return row ? toOwn(row) : null;
}

/**
 * Issue the certificate if it does not exist yet. Idempotent and race-safe: the
 * UNIQUE(user_id, course_id) constraint decides the winner (INSERT OR IGNORE), and a
 * code collision on UNIQUE(code) (about 2^-60 per pair) just retries with a fresh code.
 * The caller must have checked completion.
 */
export function issueCertificate(
  db: Db,
  userId: number,
  courseId: number,
  now: Date,
): { certificate: OwnCertificate; created: boolean } {
  const existing = getOwnCertificate(db, userId, courseId);
  if (existing) return { certificate: existing, created: false };

  const insert = stmt(
    db,
    "INSERT OR IGNORE INTO certificates (code, user_id, course_id, issued_at) VALUES (?, ?, ?, ?)",
  );
  for (let attempt = 0; attempt < 5; attempt++) {
    const result = insert.run(generateCertificateCode(), userId, courseId, now.toISOString());
    // Inserted, or ignored because the (user, course) row exists or the code collided.
    const cert = getOwnCertificate(db, userId, courseId);
    if (cert) return { certificate: cert, created: Number(result.changes) === 1 };
  }
  throw new Error("could not allocate a unique certificate code");
}

export function getPublicCertificate(db: Db, code: string): PublicCertificate | null {
  const row = stmt(db, `${CERT_SELECT} WHERE cert.code = ?`).get(code) as CertRow | undefined;
  if (!row) return null;
  return {
    code: row.code,
    issuedAt: row.issued_at,
    course: { title: row.course_title },
    recipient: { displayName: row.display_name },
  };
}
