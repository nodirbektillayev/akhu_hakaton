import "dotenv/config";
import { randomBytes } from "node:crypto";

export interface Config {
  env: "development" | "production" | "test";
  port: number;
  jwtSecret: string;
  jwtExpiresIn: string;
  dbPath: string;
  corsOrigins: string[];
  rateLimitEnabled: boolean;
  ai: {
    enabled: boolean;
    model: string;
  };
  gamification: {
    dailyGoalSeconds: number;
    /** Max seconds credited between two heartbeats (anti-cheat + idle cap). */
    heartbeatMaxGapSeconds: number;
  };
}

function int(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const rawEnv = process.env.NODE_ENV;
  const env: Config["env"] =
    rawEnv === "production" || rawEnv === "test" ? rawEnv : "development";

  let jwtSecret = process.env.JWT_SECRET ?? "";
  if (jwtSecret.length < 32) {
    if (env === "production") {
      throw new Error("JWT_SECRET must be set (>= 32 chars) in production");
    }
    // Dev/test: ephemeral secret, tokens are invalidated on restart.
    jwtSecret = randomBytes(48).toString("hex");
  }

  const base: Config = {
    env,
    port: int(process.env.PORT, 4000),
    jwtSecret,
    jwtExpiresIn: "7d",
    dbPath: process.env.DB_PATH ?? "./data/app.db",
    corsOrigins: (process.env.CORS_ORIGINS ?? "http://localhost:5173")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    rateLimitEnabled: env !== "test",
    ai: {
      enabled: Boolean(process.env.ANTHROPIC_API_KEY),
      model: process.env.ANTHROPIC_MODEL || "claude-opus-5-5",
    },
    gamification: {
      dailyGoalSeconds: int(process.env.DAILY_GOAL_SECONDS, 900),
      heartbeatMaxGapSeconds: 60,
    },
  };
  return { ...base, ...overrides };
}
