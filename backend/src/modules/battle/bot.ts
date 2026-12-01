import type { AppContext } from "../../context.ts";

/**
 * The battle opponent is simulated entirely on the server: no model is involved and the
 * user never sends text anywhere. Its plan for each question (correct or not, and when it
 * "answers") is decided when the question is issued, using an injectable RNG.
 */

export type Difficulty = "easy" | "medium" | "hard";
export const DIFFICULTIES: readonly Difficulty[] = ["easy", "medium", "hard"];

/** Uniform float in [0, 1). */
export type Rng = () => number;

export interface BotProfile {
  name: string;
  /** Probability of answering a question correctly. */
  accuracy: number;
  /** Answer time in ms, uniform in [minMs, maxMs]. */
  minMs: number;
  maxMs: number;
  /** Coins for the first win per (user, topic, difficulty). */
  winBonus: number;
}

export const BOTS: Record<Difficulty, BotProfile> = {
  easy: { name: "Rookie Bot", accuracy: 0.5, minMs: 8000, maxMs: 16000, winBonus: 2 },
  medium: { name: "Pro Bot", accuracy: 0.7, minMs: 5000, maxMs: 12000, winBonus: 4 },
  hard: { name: "Master Bot", accuracy: 0.85, minMs: 3000, maxMs: 8000, winBonus: 6 },
};

export const TIME_PER_QUESTION_MS = 20_000;
/** Network/render slack: answers up to this much after the deadline still count. */
export const ANSWER_GRACE_MS = 2_000;

/** correct = 100 + round(50 * (1 - t/20000)); wrong or timed out = 0. */
export function roundPoints(correct: boolean, timeMs: number): number {
  if (!correct) return 0;
  const t = Math.min(Math.max(timeMs, 0), TIME_PER_QUESTION_MS);
  return 100 + Math.round(50 * (1 - t / TIME_PER_QUESTION_MS));
}

export interface BotPlan {
  correct: boolean;
  timeMs: number;
}

export function planBotAnswer(difficulty: Difficulty, rng: Rng): BotPlan {
  const bot = BOTS[difficulty];
  const correct = rng() < bot.accuracy;
  const timeMs = bot.minMs + Math.floor(rng() * (bot.maxMs - bot.minMs + 1));
  return { correct, timeMs: Math.min(timeMs, bot.maxMs) };
}

/** Fisher-Yates shuffle (returns a new array). */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rng() * (i + 1)));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const rngByCtx = new WeakMap<AppContext, Rng>();

/** Override the battle RNG for one app context (tests use a seeded RNG). */
export function setBattleRng(ctx: AppContext, rng: Rng): void {
  rngByCtx.set(ctx, rng);
}

export function battleRng(ctx: AppContext): Rng {
  return rngByCtx.get(ctx) ?? Math.random;
}

/** Small deterministic PRNG (mulberry32) for tests and reproducible simulations. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
