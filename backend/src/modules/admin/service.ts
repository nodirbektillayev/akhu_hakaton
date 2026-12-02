import type { AppContext } from "../../context.ts";
import { tx, type Db } from "../../db/index.ts";
import { conflict, notFound, badRequest } from "../../lib/errors.ts";
import { dayKey, dayStartMs } from "../../lib/time.ts";
import { youtubeVideoId } from "../courses/service.ts";
import { defaultPlaylistFetcher, type PlaylistFetcher } from "./youtube.ts";

/* ------------------------------------------------------------------ */
/* Playlist fetcher injection (tests). AppContext has no slot for it,  */
/* so it is keyed by context: no global state shared between tests.    */
/* ------------------------------------------------------------------ */
const fetchers = new WeakMap<AppContext, PlaylistFetcher>();

export function setPlaylistFetcher(ctx: AppContext, fetcher: PlaylistFetcher | null): void {
  if (fetcher) fetchers.set(ctx, fetcher);
  else fetchers.delete(ctx);
}

export function getPlaylistFetcher(ctx: AppContext): PlaylistFetcher {
  return fetchers.get(ctx) ?? defaultPlaylistFetcher;
}

/* ------------------------------------------------------------------ */
/* Courses                                                             */
/* ------------------------------------------------------------------ */
export interface AdminCourse {
  id: number;
  slug: string;
  title: string;
  description: string;
  level: string;
  coverUrl: string | null;
  published: boolean;
  topicCount: number;
  totalDurationSec: number;
  enrolledCount: number;
  createdAt: string;
}

interface AdminCourseRow {
  id: number;
  slug: string;
  title: string;
  description: string;
  level: string;
  cover_url: string | null;
  published: number;
  topic_count: number;
  total_duration: number;
  enrolled: number;
  created_at: string;
}

const ADMIN_COURSE_SQL = `
  SELECT c.id, c.slug, c.title, c.description, c.level, c.cover_url, c.published, c.created_at,
         (SELECT COUNT(*) FROM topics t WHERE t.course_id = c.id) AS topic_count,
         (SELECT COALESCE(SUM(t.duration_sec), 0) FROM topics t WHERE t.course_id = c.id) AS total_duration,
         (SELECT COUNT(*) FROM enrollments e WHERE e.course_id = c.id) AS enrolled
    FROM courses c`;

function toAdminCourse(r: AdminCourseRow): AdminCourse {
  return {
    id: r.id,
    slug: r.slug,
    title: r.title,
    description: r.description,
    level: r.level,
    coverUrl: r.cover_url,
    published: r.published === 1,
    topicCount: r.topic_count,
    totalDurationSec: r.total_duration,
    enrolledCount: r.enrolled,
    createdAt: r.created_at,
  };
}

export function listAdminCourses(db: Db): AdminCourse[] {
  const rows = db.prepare(`${ADMIN_COURSE_SQL} ORDER BY c.id`).all() as unknown as AdminCourseRow[];
  return rows.map(toAdminCourse);
}

export function getAdminCourse(db: Db, courseId: number): AdminCourse | null {
  const row = db.prepare(`${ADMIN_COURSE_SQL} WHERE c.id = ?`).get(courseId) as unknown as AdminCourseRow | undefined;
  return row ? toAdminCourse(row) : null;
}

function requireCourse(db: Db, courseId: number): void {
  if (!db.prepare("SELECT 1 FROM courses WHERE id = ?").get(courseId)) throw notFound("Kurs topilmadi");
}

/** ASCII slug from a title ("Python asoslari" -> "python-asoslari"), unique among courses. */
export function uniqueSlug(db: Db, title: string): string {
  const base =
    title
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/['`ʻʼ‘’]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/g, "") || "kurs";
  const taken = db.prepare("SELECT 1 FROM courses WHERE slug = ?");
  let slug = base;
  for (let n = 2; taken.get(slug); n++) slug = `${base}-${n}`;
  return slug;
}

/** Community channels every new course gets (same as the Uzbek seed courses). */
export const DEFAULT_CHANNELS = [
  { name: "Umumiy", description: "Kurs bo'yicha umumiy suhbat", position: 0 },
  { name: "Savol-javob", description: "Mavzular bo'yicha savollar", position: 1 },
] as const;

export interface CourseInput {
  title: string;
  description: string;
  level: string;
  coverUrl: string | null;
  published: boolean;
}

export function createCourse(db: Db, input: CourseInput, now: Date): AdminCourse {
  const id = tx(db, () => {
    const slug = uniqueSlug(db, input.title);
    const courseId = Number(
      db
        .prepare(
          `INSERT INTO courses (slug, title, description, level, cover_url, published, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(slug, input.title, input.description, input.level, input.coverUrl, input.published ? 1 : 0, now.toISOString())
        .lastInsertRowid,
    );
    const insChannel = db.prepare("INSERT INTO channels (course_id, name, description, position) VALUES (?, ?, ?, ?)");
    for (const ch of DEFAULT_CHANNELS) insChannel.run(courseId, ch.name, ch.description, ch.position);
    return courseId;
  });
  return getAdminCourse(db, id)!;
}

export function updateCourse(db: Db, courseId: number, patch: Partial<CourseInput>): AdminCourse {
  tx(db, () => {
    requireCourse(db, courseId);
    const sets: string[] = [];
    const args: Array<string | number | null> = [];
    if (patch.title !== undefined) (sets.push("title = ?"), args.push(patch.title));
    if (patch.description !== undefined) (sets.push("description = ?"), args.push(patch.description));
    if (patch.level !== undefined) (sets.push("level = ?"), args.push(patch.level));
    if (patch.coverUrl !== undefined) (sets.push("cover_url = ?"), args.push(patch.coverUrl));
    if (patch.published !== undefined) (sets.push("published = ?"), args.push(patch.published ? 1 : 0));
    if (sets.length) db.prepare(`UPDATE courses SET ${sets.join(", ")} WHERE id = ?`).run(...args, courseId);
  });
  return getAdminCourse(db, courseId)!;
}

/**
 * Delete a course only while nobody has learned anything in it: enrollments, kept topic
 * progress (survives unenroll) and certificates all block deletion (409). Unpublish instead.
 */
export function deleteCourse(db: Db, courseId: number): void {
  tx(db, () => {
    requireCourse(db, courseId);
    const used = db
      .prepare(
        `SELECT EXISTS (SELECT 1 FROM enrollments WHERE course_id = ?)
             OR EXISTS (SELECT 1 FROM certificates WHERE course_id = ?)
             OR EXISTS (SELECT 1 FROM topic_progress tp JOIN topics t ON t.id = tp.topic_id WHERE t.course_id = ?)
             AS used`,
      )
      .get(courseId, courseId, courseId) as { used: number };
    if (used.used) {
      throw conflict("Bu kursga o'quvchilar yozilgan, uni o'chirib bo'lmaydi. O'rniga nashrdan oling.");
    }
    db.prepare("DELETE FROM courses WHERE id = ?").run(courseId);
  });
}

/* ------------------------------------------------------------------ */
/* Topics                                                              */
/* ------------------------------------------------------------------ */
export interface AdminTopic {
  id: number;
  courseId: number;
  position: number;
  title: string;
  videoUrl: string;
  videoId: string | null;
  summary: string;
  durationSec: number;
  hasFallbackQuiz: boolean;
}

interface TopicRow {
  id: number;
  course_id: number;
  position: number;
  title: string;
  video_url: string;
  summary: string;
  duration_sec: number;
  has_fallback: number;
}

const TOPIC_SQL = `SELECT id, course_id, position, title, video_url, summary, duration_sec,
                          fallback_quiz_json IS NOT NULL AS has_fallback
                     FROM topics`;

function toAdminTopic(r: TopicRow): AdminTopic {
  return {
    id: r.id,
    courseId: r.course_id,
    position: r.position,
    title: r.title,
    videoUrl: r.video_url,
    videoId: youtubeVideoId(r.video_url),
    summary: r.summary,
    durationSec: r.duration_sec,
    hasFallbackQuiz: r.has_fallback === 1,
  };
}

export function listAdminTopics(db: Db, courseId: number): AdminTopic[] {
  requireCourse(db, courseId);
  const rows = db.prepare(`${TOPIC_SQL} WHERE course_id = ? ORDER BY position`).all(courseId) as unknown as TopicRow[];
  return rows.map(toAdminTopic);
}

function getAdminTopic(db: Db, topicId: number): AdminTopic | null {
  const row = db.prepare(`${TOPIC_SQL} WHERE id = ?`).get(topicId) as unknown as TopicRow | undefined;
  return row ? toAdminTopic(row) : null;
}

export const watchUrl = (videoId: string) => `https://www.youtube.com/watch?v=${videoId}`;
export const thumbnailUrl = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;

export interface TopicInput {
  title: string;
  videoId: string;
  summary: string;
  durationSec: number;
}

function nextPosition(db: Db, courseId: number): number {
  const r = db.prepare("SELECT COALESCE(MAX(position), 0) AS p FROM topics WHERE course_id = ?").get(courseId) as {
    p: number;
  };
  return r.p + 1;
}

/** A course without a cover gets the first video's thumbnail. */
function fillCoverIfMissing(db: Db, courseId: number, videoId: string): void {
  db.prepare("UPDATE courses SET cover_url = ? WHERE id = ? AND (cover_url IS NULL OR cover_url = '')").run(
    thumbnailUrl(videoId),
    courseId,
  );
}

export function createTopic(db: Db, courseId: number, input: TopicInput): AdminTopic {
  const id = tx(db, () => {
    requireCourse(db, courseId);
    const topicId = Number(
      db
        .prepare(
          `INSERT INTO topics (course_id, position, title, video_url, summary, duration_sec, fallback_quiz_json)
           VALUES (?, ?, ?, ?, ?, ?, NULL)`,
        )
        .run(courseId, nextPosition(db, courseId), input.title, watchUrl(input.videoId), input.summary, input.durationSec)
        .lastInsertRowid,
    );
    fillCoverIfMissing(db, courseId, input.videoId);
    return topicId;
  });
  return getAdminTopic(db, id)!;
}

/**
 * Append several topics in order. Videos already in the course are skipped so a
 * playlist can be re-imported to pick up new videos only.
 */
export function bulkCreateTopics(
  db: Db,
  courseId: number,
  items: TopicInput[],
): { created: AdminTopic[]; skipped: string[] } {
  const result = tx(db, () => {
    requireCourse(db, courseId);
    const existing = new Set(
      (db.prepare("SELECT video_url FROM topics WHERE course_id = ?").all(courseId) as Array<{ video_url: string }>)
        .map((r) => youtubeVideoId(r.video_url))
        .filter((v): v is string => v !== null),
    );
    const ins = db.prepare(
      `INSERT INTO topics (course_id, position, title, video_url, summary, duration_sec, fallback_quiz_json)
       VALUES (?, ?, ?, ?, ?, ?, NULL)`,
    );
    let position = nextPosition(db, courseId);
    const ids: number[] = [];
    const skipped: string[] = [];
    for (const it of items) {
      if (existing.has(it.videoId)) {
        skipped.push(it.videoId);
        continue;
      }
      existing.add(it.videoId);
      ids.push(Number(ins.run(courseId, position++, it.title, watchUrl(it.videoId), it.summary, it.durationSec).lastInsertRowid));
    }
    const first = items.find((it) => !skipped.includes(it.videoId));
    if (first) fillCoverIfMissing(db, courseId, first.videoId);
    return { ids, skipped };
  });
  return { created: result.ids.map((id) => getAdminTopic(db, id)!), skipped: result.skipped };
}

export function updateTopic(db: Db, topicId: number, patch: Partial<TopicInput>): AdminTopic {
  tx(db, () => {
    const before = getAdminTopic(db, topicId);
    if (!before) throw notFound("Mavzu topilmadi");
    const sets: string[] = [];
    const args: Array<string | number> = [];
    if (patch.title !== undefined) (sets.push("title = ?"), args.push(patch.title));
    if (patch.summary !== undefined) (sets.push("summary = ?"), args.push(patch.summary));
    if (patch.durationSec !== undefined) (sets.push("duration_sec = ?"), args.push(patch.durationSec));
    if (patch.videoId !== undefined) (sets.push("video_url = ?"), args.push(watchUrl(patch.videoId)));
    if (!sets.length) return;
    db.prepare(`UPDATE topics SET ${sets.join(", ")} WHERE id = ?`).run(...args, topicId);
    // The cached question pool was generated from the old content: regenerate on next use.
    const contentChanged =
      (patch.title !== undefined && patch.title !== before.title) ||
      (patch.summary !== undefined && patch.summary !== before.summary) ||
      (patch.videoId !== undefined && patch.videoId !== before.videoId);
    if (contentChanged) db.prepare("DELETE FROM quizzes WHERE topic_id = ?").run(topicId);
  });
  return getAdminTopic(db, topicId)!;
}

/** 409 once anyone has progress, quiz attempts or battles on the topic. */
export function deleteTopic(db: Db, topicId: number): void {
  tx(db, () => {
    if (!db.prepare("SELECT 1 FROM topics WHERE id = ?").get(topicId)) throw notFound("Mavzu topilmadi");
    const used = db
      .prepare(
        `SELECT EXISTS (SELECT 1 FROM topic_progress WHERE topic_id = ?)
             OR EXISTS (SELECT 1 FROM battles WHERE topic_id = ?)
             OR EXISTS (SELECT 1 FROM quiz_attempts WHERE topic_id = ?)
             AS used`,
      )
      .get(topicId, topicId, topicId) as { used: number };
    if (used.used) throw conflict("Bu mavzu bo'yicha o'quvchilar natijasi bor, uni o'chirib bo'lmaydi");
    db.prepare("DELETE FROM topics WHERE id = ?").run(topicId);
  });
}

/**
 * Set the course's topic order. topicIds must be exactly the course's topics. Two passes
 * (negative temporaries first) keep UNIQUE(course_id, position) satisfied at every step.
 */
export function reorderTopics(db: Db, courseId: number, topicIds: number[]): AdminTopic[] {
  tx(db, () => {
    requireCourse(db, courseId);
    const current = (
      db.prepare("SELECT id FROM topics WHERE course_id = ?").all(courseId) as Array<{ id: number }>
    ).map((r) => r.id);
    const wanted = new Set(topicIds);
    if (wanted.size !== topicIds.length || wanted.size !== current.length || current.some((id) => !wanted.has(id))) {
      throw badRequest("Mavzular ro'yxati kursdagi mavzularga mos kelmaydi");
    }
    const set = db.prepare("UPDATE topics SET position = ? WHERE id = ? AND course_id = ?");
    topicIds.forEach((id, i) => set.run(-(i + 1), id, courseId));
    topicIds.forEach((id, i) => set.run(i + 1, id, courseId));
  });
  return listAdminTopics(db, courseId);
}

/* ------------------------------------------------------------------ */
/* Stats                                                               */
/* ------------------------------------------------------------------ */
export interface AdminStats {
  users: number;
  newUsersToday: number;
  activeToday: number;
  courses: number;
  publishedCourses: number;
  topics: number;
  enrollments: number;
  battlesToday: number;
  coinsIssued: number;
  coinsIssuedToday: number;
}

export function getStats(db: Db, now: Date): AdminStats {
  const today = dayKey(now);
  const startIso = new Date(dayStartMs(today)).toISOString();
  const n = (sql: string, ...args: Array<string | number>) =>
    Number((db.prepare(sql).get(...args) as { n: number | null }).n ?? 0);
  return {
    users: n("SELECT COUNT(*) AS n FROM users"),
    newUsersToday: n("SELECT COUNT(*) AS n FROM users WHERE created_at >= ?", startIso),
    activeToday: n("SELECT COUNT(*) AS n FROM daily_activity WHERE day = ? AND active_seconds > 0", today),
    courses: n("SELECT COUNT(*) AS n FROM courses"),
    publishedCourses: n("SELECT COUNT(*) AS n FROM courses WHERE published = 1"),
    topics: n("SELECT COUNT(*) AS n FROM topics"),
    enrollments: n("SELECT COUNT(*) AS n FROM enrollments"),
    battlesToday: n("SELECT COUNT(*) AS n FROM battles WHERE created_at >= ?", startIso),
    coinsIssued: n("SELECT COALESCE(SUM(amount), 0) AS n FROM coin_transactions WHERE amount > 0"),
    coinsIssuedToday: n("SELECT COALESCE(SUM(amount), 0) AS n FROM coin_transactions WHERE amount > 0 AND day = ?", today),
  };
}
