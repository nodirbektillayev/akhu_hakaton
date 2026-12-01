import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.ts";
import { rateLimited, sharedLimiter } from "../../lib/rate-limit.ts";
import { currentUser, requireAuth } from "../../middleware/auth.ts";
import { idParam, parse } from "../../middleware/validate.ts";
import type { Rng } from "./bot.ts";
import { createBattleService } from "./service.ts";

const startSchema = z.object({
  difficulty: z.enum(["easy", "medium", "hard"]),
});

const answerSchema = z.object({
  index: z.number().int().min(0),
  /** null = the user's timer ran out. */
  answer: z.number().int().min(0).max(3).nullable(),
});

/**
 * Mounted at /api. Battle vs a server-simulated bot: no endpoint accepts user text and no
 * model sees anything from the user. Auth is applied per route so unrelated /api paths
 * fall through to other routers.
 */
export function createBattleRouter(ctx: AppContext, opts: { rng?: Rng } = {}): Router {
  const router = Router();
  const auth = requireAuth(ctx);
  const battles = createBattleService(ctx, opts);

  // Per-user limits (no-ops while ctx.config.rateLimitEnabled is false).
  const startLimiter = sharedLimiter(ctx, "battle-start", [
    { limit: 10, windowMs: 60 * 1000 },
    { limit: 40, windowMs: 60 * 60 * 1000 },
  ]);
  const answerLimiter = sharedLimiter(ctx, "battle-answer", [{ limit: 30, windowMs: 60 * 1000 }]);
  const limit =
    (limiter: typeof startLimiter): RequestHandler =>
    (req, _res, next) => {
      if (!limiter.tryHit(currentUser(req).id)) return next(rateLimited());
      next();
    };

  router.post("/topics/:topicId/watched", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    const topicId = parse(idParam, req.params.topicId);
    res.json(battles.markWatched(userId, topicId));
  });

  router.post("/topics/:topicId/battles", auth, limit(startLimiter), async (req, res) => {
    const { id: userId } = currentUser(req);
    const topicId = parse(idParam, req.params.topicId);
    const { difficulty } = parse(startSchema, req.body ?? {});
    const battle = await battles.start(userId, topicId, difficulty);
    res.status(201).json({ battle });
  });

  router.get("/battles/:battleId", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    const battleId = parse(idParam, req.params.battleId);
    res.json({ battle: battles.getState(userId, battleId) });
  });

  router.post("/battles/:battleId/answer", auth, limit(answerLimiter), (req, res) => {
    const { id: userId } = currentUser(req);
    const battleId = parse(idParam, req.params.battleId);
    const { index, answer } = parse(answerSchema, req.body ?? {});
    res.json(battles.answer(userId, battleId, index, answer));
  });

  return router;
}
