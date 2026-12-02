import type { AppContext } from "../../context.ts";
import { forbidden, notFound } from "../../lib/errors.ts";
import { isEnrolled } from "../../lib/progress.ts";

export interface CourseRow {
  id: number;
  slug: string;
  title: string;
}

/** 404 for an unknown course, 403 when the user is not enrolled in it. */
export function requireCourse(ctx: AppContext, userId: number, courseId: number): CourseRow {
  const course = ctx.db.prepare("SELECT id, slug, title FROM courses WHERE id = ?").get(courseId) as unknown as
    | CourseRow
    | undefined;
  if (!course) throw notFound("Kurs topilmadi");
  if (!isEnrolled(ctx.db, userId, courseId)) throw forbidden("Avval kursga yoziling");
  return course;
}

export function enrolledCourses(ctx: AppContext, userId: number): CourseRow[] {
  return ctx.db
    .prepare(
      `SELECT c.id, c.slug, c.title FROM enrollments e JOIN courses c ON c.id = e.course_id
        WHERE e.user_id = ? ORDER BY e.enrolled_at DESC, c.id DESC`,
    )
    .all(userId) as unknown as CourseRow[];
}

/** Topics of the course the user has watched (video_watched_at set), in course order. */
export function watchedTopics(ctx: AppContext, userId: number, courseId: number) {
  return ctx.db
    .prepare(
      `SELECT t.id, t.title FROM topic_views v JOIN topics t ON t.id = v.topic_id
        WHERE v.user_id = ? AND t.course_id = ? AND v.video_watched_at IS NOT NULL
        ORDER BY t.position`,
    )
    .all(userId, courseId) as Array<{ id: number; title: string }>;
}

/**
 * Topics of the course whose battle the user has passed (topic_progress.completed_at), in order.
 * The speed round draws on the battle's question pool and reveals right/wrong instantly, so it is
 * limited to passed topics: otherwise it would teach the battle's answers before the battle.
 */
export function passedTopics(ctx: AppContext, userId: number, courseId: number) {
  return ctx.db
    .prepare(
      `SELECT t.id, t.title FROM topic_progress p JOIN topics t ON t.id = p.topic_id
        WHERE p.user_id = ? AND t.course_id = ? AND p.completed_at IS NOT NULL
        ORDER BY t.position`,
    )
    .all(userId, courseId) as Array<{ id: number; title: string }>;
}
