import express from "express";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import type { AppContext } from "./context.ts";
import { errorHandler, notFoundHandler } from "./middleware/error.ts";
import { createAuthRouter } from "./modules/auth/routes.ts";
import { createCoursesRouter } from "./modules/courses/routes.ts";
import { createGamificationRouter } from "./modules/gamification/routes.ts";
import { createCommunityRouter } from "./modules/community/routes.ts";
import { createBattleRouter } from "./modules/battle/routes.ts";
import { createProfileRouter } from "./modules/profile/routes.ts";
import { createAchievementsRouter } from "./modules/achievements/routes.ts";
import { createCertificatesRouter } from "./modules/certificates/routes.ts";
import { createAdminRouter } from "./modules/admin/routes.ts";

export function createApp(ctx: AppContext) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", ctx.config.trustProxy);
  app.use(helmet());
  app.use(cors({ origin: ctx.config.corsOrigins, credentials: false }));
  app.use(express.json({ limit: "100kb" }));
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

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, ai: Boolean(ctx.quizGenerator) });
  });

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

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
