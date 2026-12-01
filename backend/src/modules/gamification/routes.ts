import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.ts";
import { RANKS } from "../../lib/ranks.ts";
import { currentUser, requireAuth } from "../../middleware/auth.ts";
import { parse } from "../../middleware/validate.ts";
import { dashboard, leaderboard, recordHeartbeat, weeklyStats } from "./service.ts";

const leaderboardQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export function createGamificationRouter(ctx: AppContext): Router {
  const router = Router();
  const authed = requireAuth(ctx);

  // The request body is deliberately ignored: the server measures time itself.
  router.post("/activity/heartbeat", authed, (req, res) => {
    const { id } = currentUser(req);
    res.json(recordHeartbeat(ctx, id));
  });

  router.get("/dashboard", authed, (req, res) => {
    const { id } = currentUser(req);
    res.json(dashboard(ctx, id));
  });

  router.get("/stats/weekly", authed, (req, res) => {
    const { id } = currentUser(req);
    res.json(weeklyStats(ctx, id));
  });

  router.get("/leaderboard", authed, (req, res) => {
    const { id } = currentUser(req);
    const { limit } = parse(leaderboardQuery, req.query);
    res.json(leaderboard(ctx, id, limit));
  });

  router.get("/ranks", authed, (_req, res) => {
    res.json({ ranks: RANKS });
  });

  return router;
}
