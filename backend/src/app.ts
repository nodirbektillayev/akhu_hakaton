import express from "express";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import type { AppContext } from "./context.ts";
import { createLogger, type Logger } from "./lib/logger.ts";
import { errorHandler, notFoundHandler } from "./middleware/error.ts";
import { requestId } from "./middleware/request-id.ts";
import { accessLog } from "./middleware/access-log.ts";
import { securityHeaders } from "./middleware/security.ts";
import { createHealthRouter } from "./middleware/health.ts";
import { createSpaRouter, loadSpa, type Spa } from "./middleware/static.ts";
import { createAuthRouter } from "./modules/auth/routes.ts";
import { createCoursesRouter } from "./modules/courses/routes.ts";
import { createGamificationRouter } from "./modules/gamification/routes.ts";
import { createCommunityRouter } from "./modules/community/routes.ts";
import { createBattleRouter } from "./modules/battle/routes.ts";
import { createProfileRouter } from "./modules/profile/routes.ts";
import { createAchievementsRouter } from "./modules/achievements/routes.ts";
import { createCertificatesRouter } from "./modules/certificates/routes.ts";
import { createAdminRouter } from "./modules/admin/routes.ts";
import { createEngagementRouter } from "./modules/engagement/routes.ts";
import { createGamesRouter } from "./modules/games/routes.ts";
import { createDuelRouter } from "./modules/duel/routes.ts";
import { createCallsRouter } from "./modules/calls/routes.ts";

export interface CreateAppOptions {
  /** Defaults to a logger in ctx.config.logFormat. */
  logger?: Logger;
}

export function createApp(ctx: AppContext, opts: CreateAppOptions = {}) {
  const app = express();
  const logger = opts.logger ?? createLogger(ctx.config.logFormat);
  // Built SPA (production): loaded up front so the CSP can allow its inline script by hash.
  const spa: Spa | null = ctx.config.serveStatic ? loadSpa(ctx.config.staticDir) : null;
  app.locals.logger = logger;
  // Set by server.ts on SIGTERM/SIGINT: /api/health/ready answers 503 while draining.
  app.locals.shuttingDown = false;
  app.disable("x-powered-by");
  app.set("trust proxy", ctx.config.trustProxy);
  app.use(requestId);
  app.use(accessLog(logger));
  app.use(securityHeaders(ctx.config, spa?.inlineScriptHashes));
  app.use(cors({ origin: ctx.config.corsOrigins, credentials: false }));
  app.use(express.json({ limit: "100kb" }));
  // Health probes: before the rate limiter so they are never throttled.
  app.use("/api/health", createHealthRouter(ctx));
  app.use(
    "/api",
    rateLimit({
      windowMs: 60 * 1000,
      limit: 300,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      skip: () => !ctx.config.rateLimitEnabled,
      message: { error: { code: "RATE_LIMITED", message: "Juda ko'p so'rov" } },
    }),
  );

  app.use("/api/auth", createAuthRouter(ctx));
  app.use("/api/courses", createCoursesRouter(ctx));
  // No quiz routes: the question pool is internal to the battle (getQuizService), so topic
  // completion and its coins are only reachable via "watch the video, then beat the bot".
  app.use("/api", createGamificationRouter(ctx));
  app.use("/api", createCommunityRouter(ctx));
  app.use("/api", createBattleRouter(ctx));
  app.use("/api", createProfileRouter(ctx));
  app.use("/api", createAchievementsRouter(ctx));
  app.use("/api", createCertificatesRouter(ctx));
  app.use("/api/admin", createAdminRouter(ctx));
  app.use("/api", createEngagementRouter(ctx));
  app.use("/api", createGamesRouter(ctx));
  app.use("/api", createDuelRouter(ctx));
  app.use("/api", createCallsRouter(ctx));

  // Production: the built frontend + SPA fallback (unknown /api paths still get the JSON 404).
  if (spa) app.use(createSpaRouter(spa));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
