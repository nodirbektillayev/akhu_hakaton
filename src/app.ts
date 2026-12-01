import express from "express";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import type { AppContext } from "./context.ts";
import { errorHandler, notFoundHandler } from "./middleware/error.ts";
import { createAuthRouter } from "./modules/auth/routes.ts";
import { createCoursesRouter } from "./modules/courses/routes.ts";
import { createQuizRouter } from "./modules/quiz/routes.ts";
import { createGamificationRouter } from "./modules/gamification/routes.ts";
import { createCommunityRouter } from "./modules/community/routes.ts";

export function createApp(ctx: AppContext) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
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
  app.use("/api", createQuizRouter(ctx));
  app.use("/api", createGamificationRouter(ctx));
  app.use("/api", createCommunityRouter(ctx));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
