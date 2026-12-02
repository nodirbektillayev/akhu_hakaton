import { Router } from "express";
import type { AppContext } from "../../context.ts";
import { forbidden, notFound } from "../../lib/errors.ts";
import { isEnrolled } from "../../lib/progress.ts";
import { currentUser, requireAuth } from "../../middleware/auth.ts";
import { idParam, parse } from "../../middleware/validate.ts";
import {
  courseEnrollable,
  courseExists,
  enroll,
  getCourseCard,
  getTopicDetail,
  listCourses,
  listTopics,
  recordTopicOpened,
  topicInCourse,
  unenroll,
} from "./service.ts";

const COURSE_NOT_FOUND = "Kurs topilmadi";

/**
 * Mounted at /api/courses. Auth is applied per route (not router.use) and there is
 * no catch-all, so unmatched paths such as /:courseId/channels fall through to
 * routers mounted later.
 */
export function createCoursesRouter(ctx: AppContext): Router {
  const router = Router();
  const auth = requireAuth(ctx);

  router.get("/", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    res.json(listCourses(ctx.db, userId));
  });

  router.get("/:courseId", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    const courseId = parse(idParam, req.params.courseId);
    const card = getCourseCard(ctx.db, userId, courseId);
    if (!card) throw notFound(COURSE_NOT_FOUND);
    res.json({ ...card, topics: listTopics(ctx.db, userId, courseId, card.enrolled) });
  });

  router.post("/:courseId/enroll", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    const courseId = parse(idParam, req.params.courseId);
    if (!courseEnrollable(ctx.db, userId, courseId)) throw notFound(COURSE_NOT_FOUND);
    const created = enroll(ctx.db, userId, courseId, ctx.now());
    res.status(created ? 201 : 200).json({ course: getCourseCard(ctx.db, userId, courseId) });
  });

  router.delete("/:courseId/enroll", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    const courseId = parse(idParam, req.params.courseId);
    if (!courseExists(ctx.db, courseId)) throw notFound(COURSE_NOT_FOUND);
    unenroll(ctx.db, userId, courseId);
    try {
      ctx.bus.emit("enrollment:ended", { userId, courseId });
    } catch (err) {
      console.error("[courses] enrollment:ended listener failed", err);
    }
    res.status(204).end();
  });

  router.get("/:courseId/topics/:topicId", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    const courseId = parse(idParam, req.params.courseId);
    const topicId = parse(idParam, req.params.topicId);
    if (!courseExists(ctx.db, courseId)) throw notFound(COURSE_NOT_FOUND);
    if (!isEnrolled(ctx.db, userId, courseId)) throw forbidden("Mavzuni ko'rish uchun kursga yoziling");
    // Recorded before reading so the first GET already counts as "opened".
    if (topicInCourse(ctx.db, courseId, topicId)) recordTopicOpened(ctx.db, userId, topicId, ctx.now());
    const topic = getTopicDetail(ctx.db, userId, courseId, topicId);
    if (!topic) throw notFound("Mavzu topilmadi");
    res.json(topic);
  });

  return router;
}
