import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { Server } from "socket.io";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import { tx } from "../src/db/index.ts";
import { seedAiAgentsCourse } from "../src/db/seed-ai-agents.ts";
import { awardCoins } from "../src/lib/coins.ts";
import { addDays, dayKey } from "../src/lib/time.ts";
import { seededRng, setBattleRng } from "../src/modules/battle/bot.ts";
import { attachCommunitySocket } from "../src/modules/community/socket.ts";
import { ACHIEVEMENTS } from "../src/modules/achievements/definitions.ts";
import {
  createNotification,
  isEarlyBird,
  onCoinsChanged,
  setAchievementsEnabled,
  unlockAchievement,
} from "../src/modules/achievements/service.ts";
import { advance, auth, makeTestEnv, registerUser, type TestEnv } from "./helpers.ts";

// ---------------------------------------------------------------- helpers

interface Setup {
  env: TestEnv;
  courseId: number;
  topicIds: number[];
}

function setup(opts: { start?: Date } = {}): Setup {
  const env = makeTestEnv({ start: opts.start });
  setAchievementsEnabled(env.ctx, true);
  setBattleRng(env.ctx, seededRng(42));
  const courseId = seedAiAgentsCourse(env.ctx.db, env.clock.now);
  const topicIds = (
    env.ctx.db.prepare("SELECT id FROM topics WHERE course_id = ? ORDER BY position").all(courseId) as Array<{
      id: number;
    }>
  ).map((r) => r.id);
  return { env, courseId, topicIds };
}

type User = Awaited<ReturnType<typeof registerUser>>;

/** Enrolled user who has watched the given topic's video. */
async function watchedUser(s: Setup, topicId = s.topicIds[0], existing?: User): Promise<User> {
  const user = existing ?? (await registerUser(s.env));
  if (!existing) await request(s.env.app).post(`/api/courses/${s.courseId}/enroll`).set(auth(user.token)).expect(201);
  await request(s.env.app).get(`/api/courses/${s.courseId}/topics/${topicId}`).set(auth(user.token)).expect(200);
  const { duration_sec } = s.env.ctx.db.prepare("SELECT duration_sec FROM topics WHERE id = ?").get(topicId) as {
    duration_sec: number;
  };
  advance(s.env, Math.ceil(duration_sec * 0.6));
  await request(s.env.app).post(`/api/topics/${topicId}/watched`).set(auth(user.token)).expect(200);
  return user;
}

function answerKey(env: TestEnv, battleId: number): number[] {
  const row = env.ctx.db.prepare("SELECT questions_json FROM battles WHERE id = ?").get(battleId) as {
    questions_json: string;
  };
  return (JSON.parse(row.questions_json) as Array<{ correctIndex: number }>).map((q) => q.correctIndex);
}

/** Start and play a whole battle; `pick` chooses each answer from the key. 1 s per answer. */
async function battle(
  s: Setup,
  token: string,
  difficulty: "easy" | "medium" | "hard",
  pick: (correct: number) => number | null,
  topicId = s.topicIds[0],
) {
  const start = await request(s.env.app).post(`/api/topics/${topicId}/battles`).set(auth(token)).send({ difficulty });
  assert.equal(start.status, 201, JSON.stringify(start.body));
  const id = start.body.battle.id as number;
  const key = answerKey(s.env, id);
  let last;
  for (let i = 0; i < key.length; i++) {
    advance(s.env, 1);
    last = await request(s.env.app).post(`/api/battles/${id}/answer`).set(auth(token)).send({ index: i, answer: pick(key[i]) });
    assert.equal(last.status, 200, JSON.stringify(last.body));
  }
  return last!.body.battle.result as { outcome: string; passed: boolean };
}

const allCorrect = (c: number) => c;
const allWrong = (c: number) => (c + 1) % 4;

function unlocked(env: TestEnv, userId: number): string[] {
  return (
    env.ctx.db.prepare("SELECT code FROM user_achievements WHERE user_id = ? ORDER BY code").all(userId) as Array<{
      code: string;
    }>
  ).map((r) => r.code);
}

/** Amounts of the user's achievement coin transactions, in insertion order. */
function achievementCoins(env: TestEnv, userId: number): number[] {
  return (
    env.ctx.db
      .prepare("SELECT amount FROM coin_transactions WHERE user_id = ? AND reason = 'achievement' ORDER BY id")
      .all(userId) as Array<{ amount: number }>
  ).map((r) => r.amount);
}

const reward = (code: string) => ACHIEVEMENTS.find((a) => a.code === code)!.reward;
const coinsOf = (env: TestEnv, userId: number) =>
  (env.ctx.db.prepare("SELECT coins FROM users WHERE id = ?").get(userId) as { coins: number }).coins;
const notificationCount = (env: TestEnv, userId: number) =>
  (env.ctx.db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?").get(userId) as { n: number }).n;

/** Put the user 10 s short of today's goal so the next heartbeat (30 s gap) claims it. */
async function reachGoalNow(env: TestEnv, user: User) {
  const db = env.ctx.db;
  const today = dayKey(env.clock.now);
  db.prepare(
    `INSERT INTO daily_activity (user_id, day, active_seconds) VALUES (?, ?, 890)
     ON CONFLICT (user_id, day) DO UPDATE SET active_seconds = 890`,
  ).run(user.id, today);
  db.prepare("UPDATE users SET last_heartbeat_at = ? WHERE id = ?").run(
    new Date(env.clock.now.getTime() - 30_000).toISOString(),
    user.id,
  );
  const res = await request(env.app).post("/api/activity/heartbeat").set(auth(user.token));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.justReachedGoal, true);
  return res.body;
}

async function enrollAndPost(env: TestEnv, user: User, courseId: number, body: string) {
  await request(env.app).post(`/api/courses/${courseId}/enroll`).set(auth(user.token));
  const channel = env.ctx.db.prepare("SELECT id FROM channels WHERE course_id = ? ORDER BY position LIMIT 1").get(courseId) as {
    id: number;
  };
  const res = await request(env.app).post(`/api/channels/${channel.id}/messages`).set(auth(user.token)).send({ body });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return channel.id;
}

const tick = () => new Promise((r) => setImmediate(r));

// ---------------------------------------------------------------- listing

test("achievements and notifications require auth", async () => {
  const { env } = setup();
  await request(env.app).get("/api/achievements").expect(401);
  await request(env.app).get("/api/notifications").expect(401);
  await request(env.app).post("/api/notifications/read").send({}).expect(401);
});

test("GET /api/achievements: all definitions, locked with progress for a new user", async () => {
  const { env } = setup();
  const u = await registerUser(env);
  const res = await request(env.app).get("/api/achievements").set(auth(u.token)).expect(200);
  assert.equal(res.body.total, ACHIEVEMENTS.length);
  assert.equal(res.body.total, 14);
  assert.equal(res.body.unlockedCount, 0);
  const byCode = new Map(res.body.achievements.map((a: { code: string }) => [a.code, a]));
  for (const def of ACHIEVEMENTS) {
    const a = byCode.get(def.code) as Record<string, unknown>;
    assert.ok(a, def.code);
    assert.equal(a.unlocked, false);
    assert.equal(a.unlockedAt, null);
    assert.equal(a.title, def.title);
    assert.ok(def.reward >= 5 && def.reward <= 50);
  }
  assert.equal((byCode.get("first_battle_win") as { title: string }).title, "Birinchi g'alaba");
  assert.deepEqual((byCode.get("streak_7") as { progress: unknown }).progress, { current: 0, target: 7 });
  assert.deepEqual((byCode.get("rank_gold") as { progress: unknown }).progress, { current: 0, target: 300 });
  assert.equal("progress" in (byCode.get("early_bird") as object), false);
  // Nothing was unlocked or paid by looking.
  assert.equal(coinsOf(env, u.id), 0);
});

test("achievements are on by default and can be switched off per context", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env);
  awardCoins(env.ctx.db, u.id, 150, "quiz_pass", env.clock.now);
  onCoinsChanged(env.ctx, u.id);
  assert.ok(unlocked(env, u.id).includes("rank_silver"));
  const off = makeTestEnv();
  setAchievementsEnabled(off.ctx, false);
  const v = await registerUser(off);
  assert.equal(unlockAchievement(off.ctx, v.id, "first_message"), null);
  assert.deepEqual(unlocked(off, v.id), []);
});

// ---------------------------------------------------------------- battle triggers

test("battle: first win, perfect battle and first topic unlock once and pay once", async () => {
  const s = setup();
  const u = await watchedUser(s);

  const r1 = await battle(s, u.token, "medium", allCorrect);
  assert.equal(r1.outcome, "win");
  assert.deepEqual(unlocked(s.env, u.id), ["first_battle_win", "first_topic", "perfect_battle"]);
  assert.deepEqual(
    achievementCoins(s.env, u.id).sort((a, b) => a - b),
    [reward("first_topic"), reward("first_battle_win"), reward("perfect_battle")].sort((a, b) => a - b),
  );
  // 5 (topic) + 4 (medium win) + 5 + 10 + 15
  assert.equal(coinsOf(s.env, u.id), 39);
  assert.equal(notificationCount(s.env, u.id), 3);

  // The same again: nothing new.
  const r2 = await battle(s, u.token, "medium", allCorrect);
  assert.equal(r2.outcome, "win");
  assert.equal(achievementCoins(s.env, u.id).length, 3);
  assert.equal(notificationCount(s.env, u.id), 3);

  // Winning a hard battle unlocks battle_master, once.
  const r3 = await battle(s, u.token, "hard", allCorrect);
  assert.equal(r3.outcome, "win");
  assert.ok(unlocked(s.env, u.id).includes("battle_master"));
  const r4 = await battle(s, u.token, "hard", allCorrect);
  assert.equal(r4.outcome, "win");
  assert.deepEqual(unlocked(s.env, u.id), ["battle_master", "first_battle_win", "first_topic", "perfect_battle"]);
  assert.equal(achievementCoins(s.env, u.id).length, 4);
  assert.equal(notificationCount(s.env, u.id), 4);
});

test("battle: a lost/failed battle unlocks nothing", async () => {
  const s = setup();
  const u = await watchedUser(s);
  const r = await battle(s, u.token, "easy", allWrong);
  assert.notEqual(r.outcome, "win");
  assert.equal(r.passed, false);
  assert.deepEqual(unlocked(s.env, u.id), []);
  assert.equal(notificationCount(s.env, u.id), 0);
  assert.equal(coinsOf(s.env, u.id), 0);
});

test("battle: course_complete only when the last topic of the course is completed", async () => {
  const s = setup();
  const u = await watchedUser(s);
  const nowIso = s.env.clock.now.toISOString();
  // Every topic but the first is already completed.
  const ins = s.env.ctx.db.prepare(
    "INSERT INTO topic_progress (user_id, topic_id, best_score, completed_at) VALUES (?, ?, 100, ?)",
  );
  for (const id of s.topicIds.slice(1, -1)) ins.run(u.id, id, nowIso);

  // Two topics missing (first and last): passing the first is not enough.
  await battle(s, u.token, "medium", allCorrect);
  assert.equal(unlocked(s.env, u.id).includes("course_complete"), false);
  const mid = await request(s.env.app).get("/api/achievements").set(auth(u.token)).expect(200);
  const cc = mid.body.achievements.find((a: { code: string }) => a.code === "course_complete");
  assert.deepEqual(cc.progress, { current: s.topicIds.length - 1, target: s.topicIds.length });

  const last = s.topicIds.at(-1)!;
  await watchedUser(s, last, u);
  await battle(s, u.token, "medium", allCorrect, last);
  assert.ok(unlocked(s.env, u.id).includes("course_complete"));
  assert.equal(achievementCoins(s.env, u.id).filter((c) => c === reward("course_complete")).length, 1);
});

// ---------------------------------------------------------------- daily goal triggers

test("streak achievements unlock when the streak reaches 3 / 7 / 30, once each", async () => {
  const { env } = setup();
  const u = await registerUser(env);
  const yesterday = addDays(dayKey(env.clock.now), -1);
  env.ctx.db
    .prepare("UPDATE users SET current_streak = 1, longest_streak = 1, last_streak_day = ? WHERE id = ?")
    .run(yesterday, u.id);

  await reachGoalNow(env, u); // streak 2
  assert.deepEqual(unlocked(env, u.id), []);

  advance(env, 24 * 3600);
  await reachGoalNow(env, u); // streak 3
  assert.deepEqual(unlocked(env, u.id), ["streak_3"]);

  // Jump to a 29-day streak: the next goal makes it 30 (7 and 30 both unlock).
  const today = dayKey(env.clock.now);
  env.ctx.db.prepare("UPDATE users SET current_streak = 29, longest_streak = 29, last_streak_day = ? WHERE id = ?").run(today, u.id);
  advance(env, 24 * 3600);
  const res = await reachGoalNow(env, u);
  assert.equal(res.streak.current, 30);
  // 14 + 16 + 10 + 24 + 25 + 50 = 139 coins: the rewards also crossed Kumush (100).
  assert.deepEqual(unlocked(env, u.id), ["rank_silver", "streak_3", "streak_30", "streak_7"]);

  advance(env, 24 * 3600);
  await reachGoalNow(env, u); // streak 31: nothing new
  assert.deepEqual(achievementCoins(env, u.id), [
    reward("streak_3"),
    reward("streak_7"),
    reward("streak_30"),
    reward("rank_silver"),
  ]);
  // The heartbeat response includes the achievement coins.
  const coins = coinsOf(env, u.id);
  const dash = await request(env.app).get("/api/dashboard").set(auth(u.token)).expect(200);
  assert.equal(dash.body.user.coins, coins);
});

test("early_bird: goal reached before 09:00 Tashkent unlocks; later does not", async () => {
  // 03:30 UTC = 08:30 Tashkent.
  const early = setup({ start: new Date("2026-03-10T03:30:00Z") });
  const a = await registerUser(early.env);
  await reachGoalNow(early.env, a);
  assert.deepEqual(unlocked(early.env, a.id), ["early_bird"]);

  // 04:00 UTC = 09:00 Tashkent: too late.
  const late = setup({ start: new Date("2026-03-10T04:00:00Z") });
  const b = await registerUser(late.env);
  await reachGoalNow(late.env, b);
  assert.deepEqual(unlocked(late.env, b.id), []);

  assert.equal(isEarlyBird("2026-03-10", "2026-03-10T03:59:59.999Z"), true);
  assert.equal(isEarlyBird("2026-03-10", "2026-03-10T04:00:00.000Z"), false);
  // Yesterday's goal claimed just after midnight is not an early-bird goal for that day.
  assert.equal(isEarlyBird("2026-03-09", "2026-03-09T19:00:10.000Z"), false);
});

// ---------------------------------------------------------------- community trigger

test("first_message: unlocks on the first message only", async () => {
  const { env } = setup();
  const u = await registerUser(env);
  await enrollAndPost(env, u, 1, "salom");
  await enrollAndPost(env, u, 1, "yana salom");
  assert.deepEqual(unlocked(env, u.id), ["first_message"]);
  assert.deepEqual(achievementCoins(env, u.id), [reward("first_message")]);
  assert.equal(notificationCount(env, u.id), 1);
});

// ---------------------------------------------------------------- ranks

test("rank achievements: crossing thresholds unlocks each once, cascading via rewards", async () => {
  const { env } = setup();
  const u = await registerUser(env);

  // 95 + first_message (5) = 100 -> Kumush crossed by the achievement reward itself.
  awardCoins(env.ctx.db, u.id, 95, "quiz_pass", env.clock.now);
  await enrollAndPost(env, u, 1, "salom");
  assert.deepEqual(unlocked(env, u.id), ["first_message", "rank_silver"]);
  assert.equal(coinsOf(env, u.id), 95 + 5 + reward("rank_silver"));

  // Jump past Oltin and Platina at once: both unlock, Kumush is not paid again.
  awardCoins(env.ctx.db, u.id, 700, "quiz_pass", env.clock.now);
  onCoinsChanged(env.ctx, u.id);
  onCoinsChanged(env.ctx, u.id);
  assert.deepEqual(unlocked(env, u.id), ["first_message", "rank_gold", "rank_platinum", "rank_silver"]);
  assert.deepEqual(achievementCoins(env, u.id), [
    reward("first_message"),
    reward("rank_silver"),
    reward("rank_gold"),
    reward("rank_platinum"),
  ]);
  assert.equal(unlocked(env, u.id).includes("rank_diamond"), false);
});

test("rank achievements: not unlocked below the threshold", async () => {
  const { env } = setup();
  const u = await registerUser(env);
  awardCoins(env.ctx.db, u.id, 99, "quiz_pass", env.clock.now);
  onCoinsChanged(env.ctx, u.id);
  assert.deepEqual(unlocked(env, u.id), []);
  const res = await request(env.app).get("/api/achievements").set(auth(u.token)).expect(200);
  const silver = res.body.achievements.find((a: { code: string }) => a.code === "rank_silver");
  assert.equal(silver.unlocked, false);
  assert.deepEqual(silver.progress, { current: 99, target: 100 });
});

test("GET /api/achievements backfills state-based achievements (legacy data)", async () => {
  const { env } = setup();
  const u = await registerUser(env);
  env.ctx.db.prepare("UPDATE users SET coins = 120, longest_streak = 4 WHERE id = ?").run(u.id);
  const res = await request(env.app).get("/api/achievements").set(auth(u.token)).expect(200);
  const got = res.body.achievements.filter((a: { unlocked: boolean }) => a.unlocked).map((a: { code: string }) => a.code);
  assert.deepEqual(got.sort(), ["rank_silver", "streak_3"]);
  assert.equal(res.body.unlockedCount, 2);
  const silver = res.body.achievements.find((a: { code: string }) => a.code === "rank_silver");
  assert.equal(silver.unlockedAt, env.clock.now.toISOString());
  assert.deepEqual(silver.progress, { current: 100, target: 100 });
  // Idempotent.
  await request(env.app).get("/api/achievements").set(auth(u.token)).expect(200);
  assert.equal(achievementCoins(env, u.id).length, 2);
});

// ---------------------------------------------------------------- notifications

test("notifications: newest first, paging, unread count, mark read (ids / all)", async () => {
  const { env } = setup();
  const u = await registerUser(env);
  const ids: number[] = [];
  for (let i = 1; i <= 5; i++) {
    ids.push(createNotification(env.ctx, u.id, { kind: "info", title: `n${i}`, body: "b", link: "/courses" }).id);
    advance(env, 1);
  }

  const first = await request(env.app).get("/api/notifications?limit=2").set(auth(u.token)).expect(200);
  assert.deepEqual(first.body.notifications.map((n: { title: string }) => n.title), ["n5", "n4"]);
  assert.equal(first.body.unreadCount, 5);
  assert.equal(first.body.hasMore, true);
  assert.deepEqual(Object.keys(first.body.notifications[0]).sort(), [
    "body",
    "createdAt",
    "id",
    "kind",
    "link",
    "readAt",
    "title",
  ]);
  const next = await request(env.app)
    .get(`/api/notifications?limit=2&before=${first.body.notifications[1].id}`)
    .set(auth(u.token))
    .expect(200);
  assert.deepEqual(next.body.notifications.map((n: { title: string }) => n.title), ["n3", "n2"]);
  const lastPage = await request(env.app)
    .get(`/api/notifications?limit=2&before=${next.body.notifications[1].id}`)
    .set(auth(u.token))
    .expect(200);
  assert.deepEqual(lastPage.body.notifications.map((n: { title: string }) => n.title), ["n1"]);
  assert.equal(lastPage.body.hasMore, false);

  const some = await request(env.app)
    .post("/api/notifications/read")
    .set(auth(u.token))
    .send({ ids: [ids[0], ids[1], ids[1]] })
    .expect(200);
  assert.deepEqual(some.body, { unreadCount: 3 });
  const list = await request(env.app).get("/api/notifications").set(auth(u.token)).expect(200);
  assert.equal(list.body.notifications.find((n: { id: number }) => n.id === ids[0]).readAt, env.clock.now.toISOString());
  assert.equal(list.body.notifications.find((n: { id: number }) => n.id === ids[4]).readAt, null);

  const empty = await request(env.app).post("/api/notifications/read").set(auth(u.token)).send({ ids: [] }).expect(200);
  assert.deepEqual(empty.body, { unreadCount: 3 });
  const all = await request(env.app).post("/api/notifications/read").set(auth(u.token)).send({}).expect(200);
  assert.deepEqual(all.body, { unreadCount: 0 });
  // No body at all also means "all".
  await request(env.app).post("/api/notifications/read").set(auth(u.token)).expect(200);

  for (const bad of ["limit=0", "limit=51", "limit=x", "before=-1"]) {
    const res = await request(env.app).get(`/api/notifications?${bad}`).set(auth(u.token));
    assert.equal(res.status, 400, bad);
    assert.equal(res.body.error.code, "BAD_REQUEST");
  }
  for (const body of [{ ids: "1" }, { ids: [0] }, { ids: [1.5] }, { other: 1 }]) {
    const res = await request(env.app).post("/api/notifications/read").set(auth(u.token)).send(body);
    assert.equal(res.status, 400, JSON.stringify(body));
  }
});

test("notifications are isolated between users", async () => {
  const { env } = setup();
  const alice = await registerUser(env);
  const bob = await registerUser(env);
  const a1 = createNotification(env.ctx, alice.id, { kind: "info", title: "alice" });
  createNotification(env.ctx, bob.id, { kind: "info", title: "bob" });

  const bobList = await request(env.app).get("/api/notifications").set(auth(bob.token)).expect(200);
  assert.deepEqual(bobList.body.notifications.map((n: { title: string }) => n.title), ["bob"]);
  assert.equal(bobList.body.unreadCount, 1);

  // Bob cannot mark Alice's notification read, and "all" only touches his own.
  await request(env.app).post("/api/notifications/read").set(auth(bob.token)).send({ ids: [a1.id] }).expect(200);
  await request(env.app).post("/api/notifications/read").set(auth(bob.token)).send({}).expect(200);
  const aliceList = await request(env.app).get("/api/notifications").set(auth(alice.token)).expect(200);
  assert.equal(aliceList.body.unreadCount, 1);
  assert.equal(aliceList.body.notifications[0].readAt, null);
  // Pagination cursors don't leak either.
  const cursor = await request(env.app).get(`/api/notifications?before=${a1.id + 100}`).set(auth(bob.token)).expect(200);
  assert.deepEqual(cursor.body.notifications.map((n: { title: string }) => n.title), ["bob"]);

  // Achievements are per user too.
  await enrollAndPost(env, alice, 1, "salom");
  assert.deepEqual(unlocked(env, alice.id), ["first_message"]);
  assert.deepEqual(unlocked(env, bob.id), []);
});

test("unlock notification is published on the bus after commit, never for a rolled-back unlock", async () => {
  const { env } = setup();
  const u = await registerUser(env);
  const events: Array<{ userId: number; notification: { title: string; kind: string; link: string } }> = [];
  env.ctx.bus.on("notification:new", (p) => events.push(p));

  assert.throws(() =>
    tx(env.ctx.db, () => {
      unlockAchievement(env.ctx, u.id, "first_message");
      throw new Error("boom");
    }),
  );
  await tick();
  assert.equal(events.length, 0);
  assert.deepEqual(unlocked(env, u.id), []);
  assert.equal(coinsOf(env, u.id), 0);

  const n = unlockAchievement(env.ctx, u.id, "first_message");
  assert.ok(n);
  assert.equal(unlockAchievement(env.ctx, u.id, "first_message"), null);
  await tick();
  assert.equal(events.length, 1);
  assert.equal(events[0].userId, u.id);
  assert.equal(events[0].notification.kind, "achievement");
  assert.equal(events[0].notification.link, "/achievements");
  assert.match(events[0].notification.title, /Salom, hamjamiyat!/);
});

// ---------------------------------------------------------------- socket

async function startSocketServer(env: TestEnv) {
  const httpServer: HttpServer = createServer(env.app);
  const io = new Server(httpServer);
  const detach = attachCommunitySocket(io, env.ctx);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = httpServer.address() as AddressInfo;
  const clients: ClientSocket[] = [];
  return {
    connect(token: string): Promise<ClientSocket> {
      const client = ioClient(`http://127.0.0.1:${port}`, {
        auth: { token },
        transports: ["websocket"],
        reconnection: false,
        forceNew: true,
      });
      clients.push(client);
      return new Promise((resolve, reject) => {
        client.once("connect", () => resolve(client));
        client.once("connect_error", reject);
      });
    },
    close: async () => {
      for (const c of clients) c.disconnect();
      detach();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      httpServer.closeAllConnections();
    },
  };
}

test("socket: notification:new reaches only the owner's sockets", async (t) => {
  const { env } = setup();
  const alice = await registerUser(env);
  const bob = await registerUser(env);
  const s = await startSocketServer(env);
  t.after(s.close);
  const aliceTab1 = await s.connect(alice.token);
  const aliceTab2 = await s.connect(alice.token);
  const bobSocket = await s.connect(bob.token);

  const got: unknown[] = [];
  bobSocket.on("notification:new", (n) => got.push(n));
  const received = (c: ClientSocket) =>
    new Promise<{ kind: string; title: string; id: number }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout")), 2000);
      c.once("notification:new", (n) => {
        clearTimeout(timer);
        resolve(n);
      });
    });
  const p1 = received(aliceTab1);
  const p2 = received(aliceTab2);

  await enrollAndPost(env, alice, 1, "salom");
  const [n1, n2] = await Promise.all([p1, p2]);
  assert.equal(n1.kind, "achievement");
  assert.match(n1.title, /Salom, hamjamiyat!/);
  assert.deepEqual(n1, n2);
  const stored = await request(env.app).get("/api/notifications").set(auth(alice.token)).expect(200);
  assert.equal(stored.body.notifications[0].id, n1.id);

  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(got, []);
});
