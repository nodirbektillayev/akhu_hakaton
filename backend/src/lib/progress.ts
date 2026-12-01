import type { Db } from "../db/index.ts";

/** Pass mark (percent) for a topic quiz; reaching it completes the topic. */
export const QUIZ_PASS_PERCENT = 60;

export function isEnrolled(db: Db, userId: number, courseId: number): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM enrollments WHERE user_id = ? AND course_id = ?").get(userId, courseId),
  );
}

export interface EnrolledCourseProgress {
  id: number;
  slug: string;
  title: string;
  coverUrl: string | null;
  topicCount: number;
  completedTopics: number;
  /** 0..100, integer. */
  progressPercent: number;
  enrolledAt: string;
}

/** Enrolled courses with completion percentage, most recently enrolled first. */
export function enrolledCoursesWithProgress(db: Db, userId: number): EnrolledCourseProgress[] {
  const rows = db
    .prepare(
      `SELECT c.id, c.slug, c.title, c.cover_url, e.enrolled_at,
              (SELECT COUNT(*) FROM topics t WHERE t.course_id = c.id) AS topic_count,
              (SELECT COUNT(*) FROM topic_progress tp JOIN topics t ON t.id = tp.topic_id
                WHERE t.course_id = c.id AND tp.user_id = e.user_id AND tp.completed_at IS NOT NULL) AS completed
         FROM enrollments e JOIN courses c ON c.id = e.course_id
        WHERE e.user_id = ?
        ORDER BY e.enrolled_at DESC, c.id DESC`,
    )
    .all(userId) as Array<{
    id: number;
    slug: string;
    title: string;
    cover_url: string | null;
    enrolled_at: string;
    topic_count: number;
    completed: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    title: r.title,
    coverUrl: r.cover_url,
    topicCount: r.topic_count,
    completedTopics: r.completed,
    // Integer math: (completed / count) * 100 can round down wrongly (29/100 -> 28).
    progressPercent: r.topic_count ? Math.floor((r.completed * 100) / r.topic_count) : 0,
    enrolledAt: r.enrolled_at,
  }));
}
