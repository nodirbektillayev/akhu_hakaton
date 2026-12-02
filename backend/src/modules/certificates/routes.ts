import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.ts";
import { HttpError, notFound } from "../../lib/errors.ts";
import { rateLimited, sharedLimiter } from "../../lib/rate-limit.ts";
import { currentUser, requireAuth } from "../../middleware/auth.ts";
import { idParam, parse } from "../../middleware/validate.ts";
import {
  CODE_PATTERN,
  courseCompletion,
  getOwnCertificate,
  getPublicCertificate,
  issueCertificate,
} from "./service.ts";

const COURSE_NOT_FOUND = "Kurs topilmadi";

/** Codes are shown grouped (XXXX-XXXX-XXXX): accept any case and dashes/spaces. */
const codeParam = z
  .string()
  .max(32)
  .transform((s) => s.replace(/[\s-]/g, "").toUpperCase())
  .pipe(z.string().regex(CODE_PATTERN, "Sertifikat kodi noto'g'ri"));

/**
 * Mounted at /api. Auth is applied per route (no router.use, no catch-all) so the
 * public verify endpoint works without a token and unknown paths fall through.
 */
export function createCertificatesRouter(ctx: AppContext): Router {
  const router = Router();
  const auth = requireAuth(ctx);

  // Public endpoint: per-IP limit against code enumeration (no-op while rate limits are off).
  const verifyLimiter = sharedLimiter(ctx, "certificates:verify", [
    { limit: 10, windowMs: 10 * 1000 },
    { limit: 60, windowMs: 10 * 60 * 1000 },
  ]);
  const limitVerify: RequestHandler = (req, _res, next) => {
    if (!verifyLimiter.tryHit(req.ip ?? "unknown")) return next(rateLimited());
    next();
  };

  router.get("/courses/:courseId/certificate", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    const courseId = parse(idParam, req.params.courseId);
    const certificate = getOwnCertificate(ctx.db, userId, courseId);
    if (!certificate) {
      if (!courseCompletion(ctx.db, userId, courseId)) throw notFound(COURSE_NOT_FOUND);
      throw notFound("Sertifikat hali berilmagan");
    }
    res.json({ certificate });
  });

  router.post("/courses/:courseId/certificate", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    const courseId = parse(idParam, req.params.courseId);
    const completion = courseCompletion(ctx.db, userId, courseId);
    if (!completion) throw notFound(COURSE_NOT_FOUND);
    // An issued certificate stays valid even if the course later gains topics.
    const existing = getOwnCertificate(ctx.db, userId, courseId);
    if (existing) {
      res.status(200).json({ certificate: existing });
      return;
    }
    if (!completion.complete) {
      throw new HttpError(
        403,
        "COURSE_NOT_COMPLETED",
        "Sertifikat olish uchun kursning barcha mavzularini yakunlang",
        { completedTopics: completion.completedTopics, topicCount: completion.topicCount },
      );
    }
    const { certificate, created } = issueCertificate(ctx.db, userId, courseId, ctx.now());
    res.status(created ? 201 : 200).json({ certificate });
  });

  router.get("/certificates/:code", limitVerify, (req, res) => {
    const code = parse(codeParam, req.params.code);
    const certificate = getPublicCertificate(ctx.db, code);
    if (!certificate) throw notFound("Sertifikat topilmadi");
    res.set("Cache-Control", "no-store");
    res.json({ valid: true, certificate });
  });

  return router;
}
