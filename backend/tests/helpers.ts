import request from "supertest";
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db/index.ts";
import { seedCourses } from "../src/db/seed.ts";
import { createContext, type AppContext, type QuizGenerator } from "../src/context.ts";
import { createApp } from "../src/app.ts";

export interface TestEnv {
  ctx: AppContext;
  app: ReturnType<typeof createApp>;
  /** Mutable clock: set clock.now to move time. */
  clock: { now: Date };
}

/** Fresh in-memory DB with seed courses, controllable clock, optional fake quiz generator. */
export function makeTestEnv(opts: { quizGenerator?: QuizGenerator | null; start?: Date } = {}): TestEnv {
  process.env.NODE_ENV = "test";
  const clock = { now: opts.start ?? new Date("2026-03-10T06:00:00Z") }; // 11:00 Tashkent
  const db = openDb(":memory:");
  seedCourses(db, clock.now);
  const ctx = createContext({
    db,
    config: loadConfig({ env: "test", rateLimitEnabled: false }),
    now: () => clock.now,
    quizGenerator: opts.quizGenerator ?? null,
  });
  return { ctx, app: createApp(ctx), clock };
}

let counter = 0;

/** Register a user and return its token + id. */
export async function registerUser(env: TestEnv, name?: string) {
  const username = name ?? `user${++counter}_${Date.now() % 100000}`;
  const res = await request(env.app)
    .post("/api/auth/register")
    .send({ username, email: `${username}@test.uz`, password: "password123", displayName: username });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { token: res.body.token as string, id: res.body.user.id as number, username };
}

export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Advance the test clock by seconds. */
export function advance(env: TestEnv, seconds: number) {
  env.clock.now = new Date(env.clock.now.getTime() + seconds * 1000);
}
