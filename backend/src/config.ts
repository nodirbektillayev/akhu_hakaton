import "dotenv/config";
import { randomBytes } from "node:crypto";

/** The JWT_SECRET value that used to ship in .env.example: never valid in production. */
export const EXAMPLE_JWT_SECRET = "change-me-to-a-long-random-string-at-least-32-chars";

export interface Config {
  env: "development" | "production" | "test";
  port: number;
  jwtSecret: string;
  jwtExpiresIn: string;
  dbPath: string;
  corsOrigins: string[];
  rateLimitEnabled: boolean;
  /**
   * Express "trust proxy": false (default) = use the socket address and ignore
   * X-Forwarded-For; a number = how many reverse-proxy hops to trust.
   */
  trustProxy: false | number;
  ai: {
    enabled: boolean;
    model: string;
  };
  google: {
    /** OAuth 2.0 Web client ID; null disables "Sign in with Google". */
    clientId: string | null;
  };
  /** Public URL of the web app (APP_URL), used to build links in emails. No trailing slash. */
  publicUrl: string;
  gamification: {
    dailyGoalSeconds: number;
    /** Max seconds credited for one heartbeat gap. */
    heartbeatMaxCreditSeconds: number;
    /** Gaps longer than this mean the user was away: nothing is credited. */
    heartbeatMaxGapSeconds: number;
  };
}

function int(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** TRUST_PROXY: unset/""/"0"/"false" -> false; a non-negative integer -> hop count. */
export function parseTrustProxy(raw: string | undefined): false | number {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "" || value === "0" || value === "false") return false;
  if (/^\d+$/.test(value)) return Number(value);
  throw new Error(`TRUST_PROXY must be a number of proxy hops (e.g. 1) or empty, got "${raw}"`);
}

/** True for secrets that are obviously placeholders copied from docs/examples. */
export function isPlaceholderSecret(secret: string): boolean {
  return secret === EXAMPLE_JWT_SECRET || secret.toLowerCase().includes("change-me");
}

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const rawEnv = process.env.NODE_ENV;
  const env: Config["env"] =
    rawEnv === "production" || rawEnv === "test" ? rawEnv : "development";

  let jwtSecret = process.env.JWT_SECRET ?? "";
  if (env === "production" && isPlaceholderSecret(jwtSecret)) {
    throw new Error(
      "JWT_SECRET is a placeholder value; generate a real one, e.g. node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\"",
    );
  }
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
    trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
    ai: {
      enabled: Boolean(process.env.ANTHROPIC_API_KEY),
      model: process.env.ANTHROPIC_MODEL || "claude-opus-5-5",
    },
    publicUrl: (process.env.APP_URL ?? (process.env.CORS_ORIGINS ?? "http://localhost:5173").split(",")[0]!.trim()).replace(/\/+$/, ""),
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID?.trim() || null,
    },
    gamification: {
      dailyGoalSeconds: int(process.env.DAILY_GOAL_SECONDS, 900),
      heartbeatMaxCreditSeconds: 60,
      heartbeatMaxGapSeconds: 120,
    },
  };
  return { ...base, ...overrides };
}
