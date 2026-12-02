import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.ts";
import { currentUser, requireAuth } from "../../middleware/auth.ts";
import { idParam, parse } from "../../middleware/validate.ts";
import { currentLeague } from "./league.ts";
import { attachQuestListener, claimQuest, todayQuests } from "./quests.ts";
import { buyItem, equipFrame, myCosmetics, shopState } from "./shop.ts";

const buyBody = z
  .object({
    itemId: z.string().min(1).max(64),
    /** Client-generated id for this purchase attempt: a retry / double-click replays it. */
    nonce: z.string().min(8).max(100),
  })
  .strict();

const equipBody = z.object({ itemId: z.string().min(1).max(64).nullable() }).strict();

const leagueQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30) });

/** Daily quests, coin shop, streak freeze, weekly league. Mounted at /api. */
export function createEngagementRouter(ctx: AppContext): Router {
  attachQuestListener(ctx);
  const router = Router();
  const authed = requireAuth(ctx);

  router.get("/quests/today", authed, (req, res) => {
    res.json(todayQuests(ctx, currentUser(req).id));
  });

  router.post("/quests/:id/claim", authed, (req, res) => {
    const questId = parse(idParam, req.params.id);
    res.json(claimQuest(ctx, currentUser(req).id, questId));
  });

  router.get("/shop", authed, (req, res) => {
    res.json(shopState(ctx, currentUser(req).id));
  });

  router.post("/shop/buy", authed, (req, res) => {
    const { itemId, nonce } = parse(buyBody, req.body ?? {});
    const result = buyItem(ctx, currentUser(req).id, itemId, nonce);
    res.status(result.replayed ? 200 : 201).json(result);
  });

  router.post("/shop/equip", authed, (req, res) => {
    const { itemId } = parse(equipBody, req.body ?? {});
    res.json(equipFrame(ctx, currentUser(req).id, itemId));
  });

  router.get("/me/cosmetics", authed, (req, res) => {
    res.json(myCosmetics(ctx, currentUser(req).id));
  });

  router.get("/leagues/current", authed, (req, res) => {
    const { limit } = parse(leagueQuery, req.query);
    res.json(currentLeague(ctx, currentUser(req).id, limit));
  });

  return router;
}
