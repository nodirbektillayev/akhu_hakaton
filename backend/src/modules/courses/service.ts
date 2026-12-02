import type { Db } from "../../db/index.ts";
import { isAdmin } from "../admin/roles.ts";

export interface CourseCard {
  id: number;
  slug: string;
  title: string;
  description: string;
  level: string;
  coverUrl: string | null;
  topicCount: number;
  totalDurationSec: number;
  studentsCount: number;
  enrolled: boolean;
  completedTopics: number;
  /** 0..100 integer; 0 when not enrolled. */
  progressPercent: number;
}

export interface TopicListItem {
  id: number;
  position: number;
  title: string;
  durationSec: number;
  completed: boolean;
  /** Best quiz score (percent) or null if the quiz was never submitted. */
  bestScore: number | null;
}

interface CourseRow {
  id: number;
  slug: string;
  title: string;
  description: string;
  level: string;
  cover_url: string | null;
  topic_count: number;
  total_duration: number;
  students: number;
  enrolled_at: string | null;
  completed: number;
  published: number;
}

// `?` #1 and #2 are both the current user id.
const COURSE_CARD_SQL = `
  SELECT c.id, c.slug, c.title, c.description, c.level, c.cover_url, c.published, e.enrolled_at,
         (SELECT COUNT(*) FROM topics t WHERE t.course_id = c.id) AS topic_count,
         (SELECT COALESCE(SUM(t.duration_sec), 0) FROM topics t WHERE t.course_id = c.id) AS total_duration,
         (SELECT COUNT(*) FROM enrollments e2 WHERE e2.course_id = c.id) AS students,
         (SELECT COUNT(*) FROM topic_progress tp JOIN topics t ON t.id = tp.topic_id
           WHERE t.course_id = c.id AND tp.user_id = ? AND tp.completed_at IS NOT NULL) AS completed
    FROM courses c
    LEFT JOIN enrollments e ON e.course_id = c.id AND e.user_id = ?`;

export function percent(part: number, total: number): number {
  return total > 0 ? Math.min(100, Math.floor((part * 100) / total)) : 0;
}

function toCard(r: CourseRow): CourseCard {
  const enrolled = r.enrolled_at !== null;
  const completed = enrolled ? r.completed : 0;
  return {
    id: r.id,
    slug: r.slug,
    title: r.title,
    description: r.description,
    level: r.level,
    coverUrl: r.cover_url,
    topicCount: r.topic_count,
    totalDurationSec: r.total_duration,
    studentsCount: r.students,
    enrolled,
    completedTopics: completed,
    progressPercent: enrolled ? percent(completed, r.topic_count) : 0,
  };
}

/**
 * All courses (by id) plus the user's enrolled ones (most recently enrolled first).
 * Unpublished courses are left out of `all` unless the user is an admin.
 */
export function listCourses(db: Db, userId: number): { enrolled: CourseCard[]; all: CourseCard[] } {
  const rows = db.prepare(`${COURSE_CARD_SQL} ORDER BY c.id`).all(userId, userId) as unknown as CourseRow[];
  const admin = isAdmin(db, userId);
  const all = rows.filter((r) => admin || r.published === 1).map(toCard);
  const enrolled = rows
    .filter((r) => r.enrolled_at !== null)
    .sort((a, b) => (b.enrolled_at! < a.enrolled_at! ? -1 : b.enrolled_at! > a.enrolled_at! ? 1 : b.id - a.id))
    .map(toCard);
  return { enrolled, all };
}

/** null when missing, or unpublished and the user is neither enrolled nor an admin. */
export function getCourseCard(db: Db, userId: number, courseId: number): CourseCard | null {
  const row = db.prepare(`${COURSE_CARD_SQL} WHERE c.id = ?`).get(userId, userId, courseId) as unknown as
    | CourseRow
    | undefined;
  if (!row) return null;
  if (row.published !== 1 && row.enrolled_at === null && !isAdmin(db, userId)) return null;
  return toCard(row);
}

export function courseExists(db: Db, courseId: number): boolean {
  return Boolean(db.prepare("SELECT 1 FROM courses WHERE id = ?").get(courseId));
}

/** New enrollments only into published courses (admins may enroll anywhere, e.g. to preview). */
export function courseEnrollable(db: Db, userId: number, courseId: number): boolean {
  const row = db.prepare("SELECT published FROM courses WHERE id = ?").get(courseId) as
    | { published: number }
    | undefined;
  if (!row) return false;
  if (row.published === 1 || isAdmin(db, userId)) return true;
  // Already enrolled (before it was unpublished): re-posting stays an idempotent 200.
  return Boolean(db.prepare("SELECT 1 FROM enrollments WHERE user_id = ? AND course_id = ?").get(userId, courseId));
}

/**
 * Topics of a course in order. Progress (completed/bestScore) is only shown while the
 * user is enrolled, consistent with the course card; it stays in the DB and shows
 * again after re-enrolling.
 */
export function listTopics(db: Db, userId: number, courseId: number, enrolled: boolean): TopicListItem[] {
  const rows = db
    .prepare(
      `SELECT t.id, t.position, t.title, t.duration_sec, tp.best_score, tp.completed_at
         FROM topics t
         LEFT JOIN topic_progress tp ON tp.topic_id = t.id AND tp.user_id = ?
        WHERE t.course_id = ?
        ORDER BY t.position`,
    )
    .all(userId, courseId) as unknown as Array<{
    id: number;
    position: number;
    title: string;
    duration_sec: number;
    best_score: number | null;
    completed_at: string | null;
  }>;
  return rows.map((r) => ({
    id: r.id,
    position: r.position,
    title: r.title,
    durationSec: r.duration_sec,
    completed: enrolled && r.completed_at !== null,
    bestScore: enrolled ? r.best_score : null,
  }));
}

/** Returns true if a new enrollment was created, false if it already existed. */
export function enroll(db: Db, userId: number, courseId: number, now: Date): boolean {
  const result = db
    .prepare("INSERT OR IGNORE INTO enrollments (user_id, course_id, enrolled_at) VALUES (?, ?, ?)")
    .run(userId, courseId, now.toISOString());
  return Number(result.changes) === 1;
}

/**
 * Topic progress is intentionally kept on unenroll: re-enrolling restores it, and
 * completed_at stays set so the quiz-pass coin reward can never be farmed again.
 */
export function unenroll(db: Db, userId: number, courseId: number): void {
  db.prepare("DELETE FROM enrollments WHERE user_id = ? AND course_id = ?").run(userId, courseId);
}

export type BattleOutcome = "win" | "lose" | "draw";

export interface TopicBattleSummary {
  /** The battle unlocks once the topic's video is marked as watched. */
  unlocked: boolean;
  wins: number;
  bestOutcome: BattleOutcome | null;
}

export interface TopicDetail {
  id: number;
  courseId: number;
  position: number;
  title: string;
  videoUrl: string;
  /** YouTube video id parsed from videoUrl, or null for non-YouTube videos. */
  videoId: string | null;
  summary: string;
  durationSec: number;
  completed: boolean;
  bestScore: number | null;
  videoWatched: boolean;
  battle: TopicBattleSummary;
  prevTopicId: number | null;
  nextTopicId: number | null;
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/** Extract the video id from youtube.com/watch?v=, youtu.be/, /embed/, /shorts/ and /live/ URLs. */
export function youtubeVideoId(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^(www\.|m\.)/, "");
  let id: string | null = null;
  if (host === "youtu.be") {
    id = u.pathname.split("/")[1] ?? null;
  } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (u.pathname === "/watch") id = u.searchParams.get("v");
    else {
      const m = /^\/(?:embed|shorts|live|v)\/([^/?#]+)/.exec(u.pathname);
      id = m ? m[1] : null;
    }
  }
  return id && YOUTUBE_ID.test(id) ? id : null;
}

export function topicInCourse(db: Db, courseId: number, topicId: number): boolean {
  return Boolean(db.prepare("SELECT 1 FROM topics WHERE id = ? AND course_id = ?").get(topicId, courseId));
}

/** Remember when the user first opened a topic (drives the video-watched anti-cheat). */
export function recordTopicOpened(db: Db, userId: number, topicId: number, now: Date): void {
  db.prepare(
    "INSERT OR IGNORE INTO topic_views (user_id, topic_id, first_opened_at) VALUES (?, ?, ?)",
  ).run(userId, topicId, now.toISOString());
}

const OUTCOME_RANK: Record<BattleOutcome, number> = { lose: 0, draw: 1, win: 2 };

function battleSummary(db: Db, userId: number, topicId: number, videoWatched: boolean): TopicBattleSummary {
  const rows = db
    .prepare(
      `SELECT outcome, COUNT(*) AS n FROM battles
        WHERE user_id = ? AND topic_id = ? AND status = 'finished' AND outcome IS NOT NULL
        GROUP BY outcome`,
    )
    .all(userId, topicId) as Array<{ outcome: BattleOutcome; n: number }>;
  let best: BattleOutcome | null = null;
  let wins = 0;
  for (const r of rows) {
    if (r.outcome === "win") wins = r.n;
    if (best === null || OUTCOME_RANK[r.outcome] > OUTCOME_RANK[best]) best = r.outcome;
  }
  return { unlocked: videoWatched, wins, bestOutcome: best };
}

export function getTopicDetail(db: Db, userId: number, courseId: number, topicId: number): TopicDetail | null {
  const r = db
    .prepare(
      `SELECT t.id, t.course_id, t.position, t.title, t.video_url, t.summary, t.duration_sec,
              tp.best_score, tp.completed_at, tv.video_watched_at,
              (SELECT p.id FROM topics p WHERE p.course_id = t.course_id AND p.position < t.position
                ORDER BY p.position DESC LIMIT 1) AS prev_id,
              (SELECT n.id FROM topics n WHERE n.course_id = t.course_id AND n.position > t.position
                ORDER BY n.position ASC LIMIT 1) AS next_id
         FROM topics t
         LEFT JOIN topic_progress tp ON tp.topic_id = t.id AND tp.user_id = ?
         LEFT JOIN topic_views tv ON tv.topic_id = t.id AND tv.user_id = ?
        WHERE t.id = ? AND t.course_id = ?`,
    )
    .get(userId, userId, topicId, courseId) as unknown as
    | {
        id: number;
        course_id: number;
        position: number;
        title: string;
        video_url: string;
        summary: string;
        duration_sec: number;
        best_score: number | null;
        completed_at: string | null;
        video_watched_at: string | null;
        prev_id: number | null;
        next_id: number | null;
      }
    | undefined;
  if (!r) return null;
  const videoWatched = r.video_watched_at !== null;
  return {
    id: r.id,
    courseId: r.course_id,
    position: r.position,
    title: r.title,
    videoUrl: r.video_url,
    videoId: youtubeVideoId(r.video_url),
    summary: r.summary,
    durationSec: r.duration_sec,
    completed: r.completed_at !== null,
    bestScore: r.best_score,
    videoWatched,
    battle: battleSummary(db, userId, r.id, videoWatched),
    prevTopicId: r.prev_id,
    nextTopicId: r.next_id,
  };
}

/** Course completion percent for a user (0..100). */
export function courseProgressPercent(db: Db, userId: number, courseId: number): number {
  const r = db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM topics WHERE course_id = ?) AS total,
              (SELECT COUNT(*) FROM topic_progress tp JOIN topics t ON t.id = tp.topic_id
                WHERE t.course_id = ? AND tp.user_id = ? AND tp.completed_at IS NOT NULL) AS done`,
    )
    .get(courseId, courseId, userId) as unknown as { total: number; done: number };
  return percent(r.done, r.total);
}
