import { Router } from "express";
import type { AppContext } from "../../context.ts";
import { forbidden, notFound } from "../../lib/errors.ts";
import { isEnrolled } from "../../lib/progress.ts";
import { getRank } from "../../lib/ranks.ts";
import { currentUser, requireAuth } from "../../middleware/auth.ts";
import { idParam, parse } from "../../middleware/validate.ts";
import { getDuelEngine, myDuels } from "./service.ts";

/**
 * Live PvP duels, REST part (the match itself runs over Socket.IO, see socket.ts).
 * Mounted at /api; auth is applied per route so unrelated /api paths fall through.
 */
export function createDuelRouter(ctx: AppContext): Router {
  const router = Router();
  const auth = requireAuth(ctx);
  const { db } = ctx;

  /** Recent duels + W/L/D stats of the current user. */
  router.get("/duels/me", auth, (req, res) => {
    res.json(myDuels(ctx, currentUser(req).id));
  });

  /**
   * Topics of the user's enrolled courses for the duel lobby: `ready` = battle passed (the
   * same gate the queue enforces), with live queue counts. Optional ?course=<id> filter.
   */
  router.get("/duels/topics", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    const courseId = typeof req.query.course === "string" ? parse(idParam, req.query.course) : null;
    const engine = getDuelEngine(ctx);
    const rows = db
      .prepare(
        `SELECT t.id, t.title, t.position, c.id AS course_id, c.title AS course_title,
                (tp.completed_at IS NOT NULL) AS ready
           FROM enrollments e
           JOIN courses c ON c.id = e.course_id
           JOIN topics t ON t.course_id = c.id
           LEFT JOIN topic_progress tp ON tp.user_id = e.user_id AND tp.topic_id = t.id
          WHERE e.user_id = ? AND (? IS NULL OR c.id = ?)
          ORDER BY e.enrolled_at, c.id, t.position, t.id`,
      )
      .all(userId, courseId, courseId) as Array<{
      id: number;
      title: string;
      position: number;
      course_id: number;
      course_title: string;
      ready: number;
    }>;
    res.json({
      topics: rows.map((r) => ({
        id: r.id,
        title: r.title,
        position: r.position,
        courseId: r.course_id,
        courseTitle: r.course_title,
        ready: Boolean(r.ready),
        ...engine.topicCounts(r.id),
      })),
    });
  });

  /** Live counts per topic of a course (people waiting in the queue / playing). Counts only. */
  router.get("/courses/:courseId/duels/online", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    const courseId = parse(idParam, req.params.courseId);
    const course = db.prepare("SELECT id FROM courses WHERE id = ?").get(courseId);
    if (!course) throw notFound("Kurs topilmadi");
    if (!isEnrolled(db, userId, courseId)) throw forbidden("Avval kursga yoziling");
    const engine = getDuelEngine(ctx);
    const topics = (
      db.prepare("SELECT id FROM topics WHERE course_id = ? ORDER BY position, id").all(courseId) as Array<{ id: number }>
    ).map((t) => ({ topicId: t.id, ...engine.topicCounts(t.id) }));
    res.json({
      courseId,
      topics,
      totalWaiting: topics.reduce((s, t) => s + t.waiting, 0),
      totalPlaying: topics.reduce((s, t) => s + t.playing, 0),
    });
  });

  /**
   * Classmates (same course) the current user may challenge on this topic: `ready` = passed
   * the topic's battle, `online` = has the duel screen open, `busy` = in a duel right now.
   */
  router.get("/topics/:topicId/duels/opponents", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    const topicId = parse(idParam, req.params.topicId);
    const topic = db.prepare("SELECT id, course_id, title FROM topics WHERE id = ?").get(topicId) as
      | { id: number; course_id: number; title: string }
      | undefined;
    if (!topic) throw notFound("Mavzu topilmadi");
    if (!isEnrolled(db, userId, topic.course_id)) throw forbidden("Avval kursga yoziling");
    const engine = getDuelEngine(ctx);
    const rows = db
      .prepare(
        `SELECT u.id, u.display_name, u.coins, (tp.completed_at IS NOT NULL) AS ready
           FROM enrollments e
           JOIN users u ON u.id = e.user_id
           LEFT JOIN topic_progress tp ON tp.user_id = u.id AND tp.topic_id = ?
          WHERE e.course_id = ? AND u.id <> ?
          ORDER BY u.display_name COLLATE NOCASE
          LIMIT 200`,
      )
      .all(topic.id, topic.course_id, userId) as Array<{ id: number; display_name: string; coins: number; ready: number }>;
    const opponents = rows
      .map((r) => {
        const rank = getRank(r.coins);
        return {
          id: r.id,
          displayName: r.display_name,
          rank: { key: rank.key, name: rank.name },
          ready: Boolean(r.ready),
          online: engine.isPresent(r.id),
          busy: engine.isBusy(r.id),
        };
      })
      .sort((a, b) => Number(b.online) - Number(a.online) || Number(b.ready) - Number(a.ready))
      .slice(0, 50);
    res.json({ topic: { id: topic.id, title: topic.title, courseId: topic.course_id }, opponents });
  });

  return router;
}
