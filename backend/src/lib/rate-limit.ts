import type { AppContext } from "../context.ts";
import { HttpError } from "./errors.ts";

export interface Window {
  limit: number;
  windowMs: number;
}

/**
 * In-memory sliding-window limiter keyed by an arbitrary id (e.g. user id). A hit is
 * recorded only when every window allows it. Uses ctx.now() so tests can move time,
 * and is a no-op while ctx.config.rateLimitEnabled is false.
 */
export class SlidingWindowLimiter {
  readonly #ctx: AppContext;
  readonly #windows: Window[];
  readonly #maxWindowMs: number;
  readonly #hits = new Map<string, number[]>();
  #calls = 0;

  constructor(ctx: AppContext, windows: Window[]) {
    this.#ctx = ctx;
    this.#windows = windows;
    this.#maxWindowMs = Math.max(...windows.map((w) => w.windowMs));
  }

  /** Record a hit for key; false (and nothing recorded) if any window is full. */
  tryHit(key: string | number): boolean {
    if (!this.#ctx.config.rateLimitEnabled) return true;
    const now = this.#ctx.now().getTime();
    if (++this.#calls % 1000 === 0) this.#sweep(now);

    const id = String(key);
    const hits = (this.#hits.get(id) ?? []).filter((t) => t > now - this.#maxWindowMs);
    for (const w of this.#windows) {
      let inWindow = 0;
      for (const t of hits) if (t > now - w.windowMs) inWindow++;
      if (inWindow >= w.limit) {
        this.#hits.set(id, hits);
        return false;
      }
    }
    hits.push(now);
    this.#hits.set(id, hits);
    return true;
  }

  /** Drop keys whose hits have all aged out, so the map can't grow without bound. */
  #sweep(now: number): void {
    for (const [id, hits] of this.#hits) {
      if (!hits.some((t) => t > now - this.#maxWindowMs)) this.#hits.delete(id);
    }
  }
}

/** One limiter instance per (ctx, name): shared by every caller using the same ctx. */
const registry = new WeakMap<AppContext, Map<string, SlidingWindowLimiter>>();

export function sharedLimiter(ctx: AppContext, name: string, windows: Window[]): SlidingWindowLimiter {
  let byName = registry.get(ctx);
  if (!byName) {
    byName = new Map();
    registry.set(ctx, byName);
  }
  let limiter = byName.get(name);
  if (!limiter) {
    limiter = new SlidingWindowLimiter(ctx, windows);
    byName.set(name, limiter);
  }
  return limiter;
}

export const rateLimited = (message = "Juda ko'p so'rov, biroz kuting") =>
  new HttpError(429, "RATE_LIMITED", message);
