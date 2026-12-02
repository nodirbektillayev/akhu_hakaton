import { Router } from "express";
import type { AppContext } from "../../context.ts";

/** Admin API (mounted at /api/admin). Placeholder until the admin feature lands. */
export function createAdminRouter(_ctx: AppContext): Router {
  return Router();
}
