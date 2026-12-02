import { Router, type RequestHandler } from "express";
import type { AppContext } from "../../context.ts";
import { rateLimited, sharedLimiter, type Window } from "../../lib/rate-limit.ts";
import { currentUser, requireAuth } from "../../middleware/auth.ts";
import { parse } from "../../middleware/validate.ts";
import { changePassword, changePasswordSchema, getProfile, logoutAll, updateDisplayName, updateProfileSchema } from "./service.ts";

/** Per-USER limits (in addition to the global per-IP /api limiter). */
const LIMITS = {
  /** Password attempts: each one costs a bcrypt compare/hash and could guess the current password. */
  password: [{ limit: 5, windowMs: 15 * 60_000 }],
  logoutAll: [{ limit: 10, windowMs: 15 * 60_000 }],
  update: [{ limit: 20, windowMs: 60_000 }],
} satisfies Record<string, Window[]>;

const MESSAGES: Record<keyof typeof LIMITS, string> = {
  password: "Juda ko'p urinish, 15 daqiqadan keyin qayta urining",
  logoutAll: "Juda ko'p urinish, keyinroq qayta urining",
  update: "Juda ko'p so'rov, biroz kuting",
};

/**
 * Mounted at /api. Auth is applied per route (no router.use) so unknown /api paths
 * still reach the global 404 handler.
 */
export function createProfileRouter(ctx: AppContext): Router {
  const router = Router();
  const auth = requireAuth(ctx);

  const limit =
    (action: keyof typeof LIMITS): RequestHandler =>
    (req, _res, next) => {
      const limiter = sharedLimiter(ctx, `profile:${action}`, LIMITS[action]);
      if (!limiter.tryHit(currentUser(req).id)) throw rateLimited(MESSAGES[action]);
      next();
    };

  router.get("/profile", auth, (req, res) => {
    res.json(getProfile(ctx, currentUser(req).id));
  });

  router.patch("/profile", auth, limit("update"), (req, res) => {
    const { displayName } = parse(updateProfileSchema, req.body);
    res.json({ user: updateDisplayName(ctx, currentUser(req).id, displayName) });
  });

  router.post("/profile/password", auth, limit("password"), async (req, res) => {
    const input = parse(changePasswordSchema, req.body);
    res.json(await changePassword(ctx, currentUser(req).id, input));
  });

  router.post("/profile/logout-all", auth, limit("logoutAll"), (req, res) => {
    res.json(logoutAll(ctx, currentUser(req).id));
  });

  return router;
}
