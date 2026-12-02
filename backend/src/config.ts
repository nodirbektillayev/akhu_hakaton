import "dotenv/config";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

/** frontend/dist relative to this file (backend/src/config.ts), independent of the working directory. */
export const DEFAULT_STATIC_DIR = resolve(import.meta.dirname, "../../frontend/dist");

export type LogFormat = "json" | "pretty" | "silent";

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
  /**
   * Serve the built SPA (STATIC_DIR) from this process. SERVE_STATIC=1 forces it on (startup fails
   * if index.html is missing), SERVE_STATIC=0 forces it off; unset = on in production when the
   * build exists. Dev keeps using Vite on :5173.
   */
  serveStatic: boolean;
  /** Absolute path of the built frontend (STATIC_DIR, default ../frontend/dist). */
  staticDir: string;
  /** LOG_FORMAT: json (production default), pretty (development default), silent (test default; errors still printed). */
  logFormat: LogFormat;
  /** How long graceful shutdown waits for in-flight requests before forcing connections closed. */
  shutdownTimeoutMs: number;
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

/** SERVE_STATIC: "1"/"true"/"yes" -> true, "0"/"false"/"no" -> false, unset/"" -> null (auto). */
export function parseBoolFlag(name: string, raw: string | undefined): boolean | null {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "") return null;
  if (["1", "true", "yes", "on"].includes(value)) return true;
  if (["0", "false", "no", "off"].includes(value)) return false;
  throw new Error(`${name} must be 1/0 (or true/false), got "${raw}"`);
}

function parseLogFormat(raw: string | undefined, env: Config["env"]): LogFormat {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "json" || value === "pretty" || value === "silent") return value;
  if (value !== "") throw new Error(`LOG_FORMAT must be json, pretty or silent, got "${raw}"`);
  return env === "production" ? "json" : env === "test" ? "silent" : "pretty";
}

/** True for secrets that are obviously placeholders copied from docs/examples. */
export function isPlaceholderSecret(secret: string): boolean {
  return secret === EXAMPLE_JWT_SECRET || secret.toLowerCase().includes("change-me");
}

function staticConfig(env: Config["env"]): Pick<Config, "serveStatic" | "staticDir"> {
  const rawDir = process.env.STATIC_DIR?.trim();
  const staticDir = rawDir ? resolve(rawDir) : DEFAULT_STATIC_DIR;
  const flag = parseBoolFlag("SERVE_STATIC", process.env.SERVE_STATIC);
  const serveStatic = flag ?? (env === "production" && existsSync(join(staticDir, "index.html")));
  return { serveStatic, staticDir };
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
    ...staticConfig(env),
    logFormat: parseLogFormat(process.env.LOG_FORMAT, env),
    shutdownTimeoutMs: int(process.env.SHUTDOWN_TIMEOUT_MS, 10_000),
    gamification: {
      dailyGoalSeconds: int(process.env.DAILY_GOAL_SECONDS, 900),
      heartbeatMaxCreditSeconds: 60,
      heartbeatMaxGapSeconds: 120,
    },
  };
  return { ...base, ...overrides };
}
