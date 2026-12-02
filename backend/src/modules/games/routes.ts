import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.ts";
import { rateLimited, sharedLimiter } from "../../lib/rate-limit.ts";
import { dayKey } from "../../lib/time.ts";
import { currentUser, requireAuth } from "../../middleware/auth.ts";
import { idParam, parse } from "../../middleware/validate.ts";
import {
  DAILY_COIN_CAP,
  GAME_KINDS,
  POINTS_PER_COIN,
  coinsEarnedToday,
  gameSummary,
  weeklyLeaderboard,
  type GameKind,
} from "./common.ts";
import { enrolledCourses, passedTopics, watchedTopics } from "./courses.ts";
import { hasGlossary } from "./glossary.ts";
import { MEMORY_MIN_PAIRS, createMemoryGame, openedGlossaryPairs } from "./memory.ts";
import { SPEED_DURATION_MS, createSpeedGame } from "./speed.ts";

const startSchema = z.object({ courseId: z.number().int().positive() });
const cardId = z.string().min(1).max(32);
const flipSchema = z.object({ a: cardId, b: cardId });
const answerSchema = z.object({
  index: z.number().int().min(0),
  answer: z.number().int().min(0).max(3),
});
const leaderboardQuery = z.object({
  game: z.enum(["memory", "speed"]),
  period: z.enum(["week"]).default("week"),
});

/**
 * Mounted at /api. Mini games: "Xotira" (memory match on the course glossary) and
 * "Tezkor savollar" (60-second speed round on the question pools of watched topics).
 * Everything is scored by the server; no endpoint accepts free text. Auth per route so
 * unrelated /api paths fall through to other routers.
 */
export function createGamesRouter(ctx: AppContext): Router {
  const router = Router();
  const auth = requireAuth(ctx);
  const memory = createMemoryGame(ctx);
  const speed = createSpeedGame(ctx);

  // Per-user limits (no-ops while ctx.config.rateLimitEnabled is false).
  const startLimiter = sharedLimiter(ctx, "games-start", [
    { limit: 12, windowMs: 60 * 1000 },
    { limit: 120, windowMs: 60 * 60 * 1000 },
  ]);
  const moveLimiter = sharedLimiter(ctx, "games-move", [{ limit: 120, windowMs: 60 * 1000 }]);
  const limit =
    (limiter: typeof startLimiter): RequestHandler =>
    (req, _res, next) => {
      if (!limiter.tryHit(currentUser(req).id)) return next(rateLimited());
      next();
    };

  router.get("/games/summary", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    const now = ctx.now();
    const earned = coinsEarnedToday(ctx.db, userId, dayKey(now));
    const games = Object.fromEntries(GAME_KINDS.map((g) => [g, gameSummary(ctx, userId, g, now)])) as Record<
      GameKind,
      ReturnType<typeof gameSummary>
    >;
    const courses = enrolledCourses(ctx, userId).map((c) => {
      const memoryPairs = openedGlossaryPairs(ctx, userId, c.id, c.slug).length;
      const watched = watchedTopics(ctx, userId, c.id).length;
      const passed = passedTopics(ctx, userId, c.id).length;
      return {
        id: c.id,
        title: c.title,
        watchedTopics: watched,
        memoryPairs,
        memoryAvailable: hasGlossary(c.slug),
        memoryReady: hasGlossary(c.slug) && memoryPairs >= MEMORY_MIN_PAIRS,
        passedTopics: passed,
        speedReady: passed > 0,
      };
    });
    res.json({
      day: dayKey(now),
      coins: {
        cap: DAILY_COIN_CAP,
        earnedToday: earned,
        leftToday: Math.max(0, DAILY_COIN_CAP - earned),
        pointsPerCoin: POINTS_PER_COIN,
      },
      games,
      courses,
      rules: { speedDurationMs: SPEED_DURATION_MS },
    });
  });

  router.get("/games/leaderboard", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    const { game } = parse(leaderboardQuery, req.query);
    res.json(weeklyLeaderboard(ctx, userId, game, ctx.now()));
  });

  // ---- Xotira (memory match) ----

  router.post("/games/memory/start", auth, limit(startLimiter), (req, res) => {
    const { id: userId } = currentUser(req);
    const { courseId } = parse(startSchema, req.body ?? {});
    res.status(201).json({ session: memory.start(userId, courseId) });
  });

  router.get("/games/memory/:id", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    res.json({ session: memory.get(userId, parse(idParam, req.params.id)) });
  });

  router.post("/games/memory/:id/flip-pair", auth, limit(moveLimiter), (req, res) => {
    const { id: userId } = currentUser(req);
    const sessionId = parse(idParam, req.params.id);
    const { a, b } = parse(flipSchema, req.body ?? {});
    res.json(memory.flipPair(userId, sessionId, a, b));
  });

  // ---- Tezkor savollar (speed round) ----

  router.post("/games/speed/start", auth, limit(startLimiter), async (req, res) => {
    const { id: userId } = currentUser(req);
    const { courseId } = parse(startSchema, req.body ?? {});
    res.status(201).json({ session: await speed.start(userId, courseId) });
  });

  router.get("/games/speed/:id", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    res.json({ session: speed.get(userId, parse(idParam, req.params.id)) });
  });

  router.post("/games/speed/:id/answer", auth, limit(moveLimiter), (req, res) => {
    const { id: userId } = currentUser(req);
    const sessionId = parse(idParam, req.params.id);
    const { index, answer } = parse(answerSchema, req.body ?? {});
    res.json(speed.answer(userId, sessionId, index, answer));
  });

  router.post("/games/speed/:id/finish", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    res.json({ session: speed.finish(userId, parse(idParam, req.params.id)) });
  });

  return router;
}
