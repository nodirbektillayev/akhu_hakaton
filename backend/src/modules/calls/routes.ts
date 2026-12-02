import { Router } from "express";
import type { AppContext } from "../../context.ts";
import { forbidden, notFound } from "../../lib/errors.ts";
import { isEnrolled } from "../../lib/progress.ts";
import { currentUser, requireAuth } from "../../middleware/auth.ts";
import { idParam, parse } from "../../middleware/validate.ts";
import { MAX_CALL_PARTICIPANTS, callRegistry, iceServers, liveCounts, roomParticipants } from "./state.ts";

/**
 * Live video/voice rooms, REST part. Mounted at /api; auth per route so unknown /api
 * paths still reach the global 404.
 *
 * GET /api/live/counts               -> {counts: {[courseId]: n}}  (rooms with someone in them)
 * GET /api/courses/:courseId/live    -> room state for an enrolled learner + ICE servers
 */
export function createCallsRouter(ctx: AppContext): Router {
  const router = Router();
  const auth = requireAuth(ctx);
  const reg = callRegistry(ctx);

  router.get("/live/counts", auth, (_req, res) => {
    res.json({ counts: liveCounts(reg), maxParticipants: MAX_CALL_PARTICIPANTS });
  });

  router.get("/courses/:courseId/live", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    const courseId = parse(idParam, req.params.courseId);
    if (!ctx.db.prepare("SELECT 1 FROM courses WHERE id = ?").get(courseId)) throw notFound("Kurs topilmadi");
    if (!isEnrolled(ctx.db, userId, courseId)) throw forbidden("Jonli xona faqat kursga yozilganlar uchun");
    const participants = roomParticipants(reg, courseId).map((p) => ({
      userId: p.userId,
      displayName: p.displayName,
      audio: p.audio,
      video: p.video,
      screen: p.screen,
    }));
    res.json({
      courseId,
      count: participants.length,
      participants,
      maxParticipants: MAX_CALL_PARTICIPANTS,
      full: participants.length >= MAX_CALL_PARTICIPANTS,
      iceServers: iceServers(),
    });
  });

  return router;
}
