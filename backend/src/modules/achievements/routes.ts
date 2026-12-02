import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.ts";
import { currentUser, requireAuth } from "../../middleware/auth.ts";
import { parse } from "../../middleware/validate.ts";
import { listAchievements, listNotifications, markNotificationsRead } from "./service.ts";

export const NOTIFICATIONS_DEFAULT_LIMIT = 20;
export const NOTIFICATIONS_MAX_LIMIT = 50;

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(NOTIFICATIONS_MAX_LIMIT).default(NOTIFICATIONS_DEFAULT_LIMIT),
  before: z.coerce.number().int().positive().optional(),
});

const readBody = z
  .object({
    ids: z.array(z.number().int().positive()).max(200).optional(),
  })
  .strict();

export function createAchievementsRouter(ctx: AppContext): Router {
  const router = Router();
  const authed = requireAuth(ctx);

  router.get("/achievements", authed, (req, res) => {
    const { id } = currentUser(req);
    res.json(listAchievements(ctx, id));
  });

  router.get("/notifications", authed, (req, res) => {
    const { id } = currentUser(req);
    const { limit, before } = parse(listQuery, req.query);
    res.json(listNotifications(ctx, id, { limit, before }));
  });

  router.post("/notifications/read", authed, (req, res) => {
    const { id } = currentUser(req);
    const { ids } = parse(readBody, req.body ?? {});
    res.json(markNotificationsRead(ctx, id, ids));
  });

  return router;
}
