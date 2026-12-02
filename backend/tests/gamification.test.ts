import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { advance, auth, makeTestEnv, registerUser, type TestEnv } from "./helpers.ts";
import { setAchievementsEnabled } from "../src/modules/achievements/service.ts";
import { creditForGap, effectiveStreak } from "../src/modules/gamification/service.ts";
import { addDays, dayKey } from "../src/lib/time.ts";

const heartbeat = (env: TestEnv, token: string) =>
  request(env.app).post("/api/activity/heartbeat").set(auth(token)).send({ seconds: 99999 });

/** `count` heartbeats 30s apart (no advance after the last one). Returns all response bodies. */
async function beats(env: TestEnv, token: string, count: number) {
  const out = [];
  for (let i = 0; i < count; i++) {
    if (i > 0) advance(env, 30);
    const res = await heartbeat(env, token);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    out.push(res.body);
  }
  return out;
}

/** A full day's goal from a cold start: first beat credits 0, then 30 x 30s = 900s. */
const reachGoal = (env: TestEnv, token: string) => beats(env, token, 31);

const coinTxCount = (env: TestEnv, userId: number) =>
  (env.ctx.db.prepare("SELECT COUNT(*) AS n FROM coin_transactions WHERE user_id = ?").get(userId) as { n: number }).n;

test("heartbeat requires auth", async () => {
  const env = makeTestEnv();
  for (const [method, path] of [
    ["post", "/api/activity/heartbeat"],
    ["get", "/api/dashboard"],
    ["get", "/api/stats/weekly"],
    ["get", "/api/leaderboard"],
    ["get", "/api/ranks"],
  ] as const) {
    const res = await request(env.app)[method](path);
    assert.equal(res.status, 401, path);
  }
});

test("first heartbeat credits 0, 30s gaps credit 30, client duration is ignored", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env);
  const [first, second, third] = await beats(env, u.token, 3);
  assert.equal(first.creditedSeconds, 0);
  assert.equal(first.todaySeconds, 0);
  assert.equal(first.goalSeconds, 900);
  assert.equal(first.goalReached, false);
  assert.equal(second.creditedSeconds, 30);
  assert.equal(third.creditedSeconds, 30);
  assert.equal(third.todaySeconds, 60);
  assert.equal(third.coinsAwarded, 0);
  assert.deepEqual(third.streak, { current: 0, longest: 0 });
  assert.equal(third.rank.key, "bronze");
});

test("gaps up to 120s credit min(gap, 60); longer gaps credit 0; immediate repeat credits 0", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env);
  await beats(env, u.token, 2); // 30s
  advance(env, 61); // late timer / throttled background tab
  const late = await heartbeat(env, u.token);
  assert.equal(late.body.creditedSeconds, 60);
  assert.equal(late.body.todaySeconds, 90);
  const again = await heartbeat(env, u.token); // same instant
  assert.equal(again.body.creditedSeconds, 0);
  advance(env, 120); // edge: still counted, capped at 60
  const edge = await heartbeat(env, u.token);
  assert.equal(edge.body.creditedSeconds, 60);
  assert.equal(edge.body.todaySeconds, 150);
  advance(env, 121); // user was away
  const away = await heartbeat(env, u.token);
  assert.equal(away.body.creditedSeconds, 0);
  assert.equal(away.body.todaySeconds, 150);
  advance(env, 45);
  const normal = await heartbeat(env, u.token);
  assert.equal(normal.body.creditedSeconds, 45);
  assert.equal(normal.body.todaySeconds, 195);
});

test("creditForGap helper", () => {
  assert.equal(creditForGap(0, 60, 120), 0);
  assert.equal(creditForGap(-5, 60, 120), 0);
  assert.equal(creditForGap(30, 60, 120), 30);
  assert.equal(creditForGap(60, 60, 120), 60);
  assert.equal(creditForGap(90, 60, 120), 60);
  assert.equal(creditForGap(120, 60, 120), 60);
  assert.equal(creditForGap(121, 60, 120), 0);
  assert.equal(creditForGap(Number.NaN, 60, 120), 0);
});

test("reaching the daily goal awards 12 coins once and starts the streak", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env);
  const results = await reachGoal(env, u.token);
  const reached = results.filter((r) => r.justReachedGoal);
  assert.equal(reached.length, 1);
  const last = results.at(-1);
  assert.equal(last.todaySeconds, 900);
  assert.equal(last.justReachedGoal, true);
  assert.equal(last.goalReached, true);
  assert.equal(last.coinsAwarded, 12);
  assert.equal(last.coins, 12);
  assert.deepEqual(last.streak, { current: 1, longest: 1 });

  // More activity the same day: no more coins.
  const more = await beats(env, u.token, 5);
  for (const r of more.slice(1)) {
    assert.equal(r.creditedSeconds, 30);
    assert.equal(r.justReachedGoal, false);
    assert.equal(r.coinsAwarded, 0);
    assert.equal(r.goalReached, true);
  }
  assert.equal(more.at(-1).coins, 12);
  assert.equal(more.at(-1).todaySeconds, 900 + 4 * 30); // first beat is at the same instant: 0s
  assert.equal(coinTxCount(env, u.id), 1);
});

test("concurrent heartbeats at the threshold award the goal only once", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env);
  const db = env.ctx.db;
  const today = dayKey(env.clock.now);
  db.prepare("INSERT INTO daily_activity (user_id, day, active_seconds) VALUES (?, ?, 890)").run(u.id, today);
  db.prepare("UPDATE users SET last_heartbeat_at = ? WHERE id = ?").run(
    new Date(env.clock.now.getTime() - 30_000).toISOString(),
    u.id,
  );
  const results = await Promise.all(Array.from({ length: 8 }, () => heartbeat(env, u.token)));
  const winners = results.filter((r) => r.body.justReachedGoal);
  assert.equal(winners.length, 1);
  assert.equal(results.reduce((s, r) => s + r.body.creditedSeconds, 0), 30);
  assert.equal(coinTxCount(env, u.id), 1);
  const coins = (db.prepare("SELECT coins FROM users WHERE id = ?").get(u.id) as { coins: number }).coins;
  assert.equal(coins, 12);
});

test("consecutive days grow the streak; skipping a day resets it", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env);

  const day1 = (await reachGoal(env, u.token)).at(-1);
  assert.equal(day1.coinsAwarded, 12);

  advance(env, 24 * 3600);
  // Before today's goal, yesterday's streak is still alive.
  let dash = await request(env.app).get("/api/dashboard").set(auth(u.token));
  assert.equal(dash.body.streak.current, 1);
  assert.equal(dash.body.streak.goalReached, false);
  const day2 = (await reachGoal(env, u.token)).at(-1);
  assert.equal(day2.creditedSeconds, 30);
  assert.equal(day2.coinsAwarded, 14);
  assert.deepEqual(day2.streak, { current: 2, longest: 2 });
  assert.equal(day2.coins, 26);

  // Skip day 3 entirely; on day 4 the streak is broken.
  advance(env, 2 * 24 * 3600);
  dash = await request(env.app).get("/api/dashboard").set(auth(u.token));
  assert.equal(dash.body.streak.current, 0);
  assert.equal(dash.body.streak.longest, 2);
  const day4 = (await reachGoal(env, u.token)).at(-1);
  assert.equal(day4.coinsAwarded, 12);
  assert.deepEqual(day4.streak, { current: 1, longest: 2 });
  assert.equal(day4.coins, 38);
});

test("streak bonus is capped at 7 days", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env);
  const yesterday = addDays(dayKey(env.clock.now), -1);
  env.ctx.db
    .prepare("UPDATE users SET current_streak = 9, longest_streak = 9, last_streak_day = ? WHERE id = ?")
    .run(yesterday, u.id);
  const last = (await reachGoal(env, u.token)).at(-1);
  assert.equal(last.coinsAwarded, 24);
  assert.deepEqual(last.streak, { current: 10, longest: 10 });
});

test("effectiveStreak helper", () => {
  assert.equal(effectiveStreak(5, "2026-03-10", "2026-03-10"), 5);
  assert.equal(effectiveStreak(5, "2026-03-09", "2026-03-10"), 5);
  assert.equal(effectiveStreak(5, "2026-03-08", "2026-03-10"), 0);
  assert.equal(effectiveStreak(0, null, "2026-03-10"), 0);
  assert.equal(effectiveStreak(3, "2026-02-28", "2026-03-01"), 3);
});

test("Tashkent day boundary splits activity at 19:00 UTC", async () => {
  const env = makeTestEnv({ start: new Date("2026-03-10T18:59:20Z") });
  const u = await registerUser(env);
  await heartbeat(env, u.token); // 23:59:20 Tashkent
  advance(env, 30);
  const before = await heartbeat(env, u.token); // 23:59:50 Tashkent, 2026-03-10
  assert.equal(before.body.todaySeconds, 30);
  advance(env, 20);
  const after = await heartbeat(env, u.token); // 00:00:10 Tashkent, 2026-03-11
  // The 20s gap is split at midnight: 10s for 03-10, 10s for 03-11.
  assert.equal(after.body.creditedSeconds, 20);
  assert.equal(after.body.todaySeconds, 10);

  const rows = env.ctx.db
    .prepare("SELECT day, active_seconds FROM daily_activity WHERE user_id = ? ORDER BY day")
    .all(u.id) as Array<{ day: string; active_seconds: number }>;
  assert.deepEqual(
    rows.map((r) => [r.day, r.active_seconds]),
    [
      ["2026-03-10", 40],
      ["2026-03-11", 10],
    ],
  );
  const weekly = await request(env.app).get("/api/stats/weekly").set(auth(u.token));
  assert.equal(weekly.body.days.at(-1).day, "2026-03-11");
  assert.equal(weekly.body.days.at(-1).activeSeconds, 10);
  assert.equal(weekly.body.days.at(-2).activeSeconds, 40);
});

test("a heartbeat just after midnight completes the previous day's goal", async () => {
  // 23:44:50 Tashkent: 30 beats 30s apart (870s) end at 23:59:20, one more 20s -> 23:59:40 (890s).
  const env = makeTestEnv({ start: new Date("2026-03-10T18:44:50Z") });
  const u = await registerUser(env);
  const db = env.ctx.db;
  // Yesterday (03-09) the goal was reached, so finishing 03-10 continues the streak.
  db.prepare("UPDATE users SET current_streak = 1, longest_streak = 1, last_streak_day = '2026-03-09' WHERE id = ?").run(
    u.id,
  );
  await beats(env, u.token, 30);
  advance(env, 20);
  const before = await heartbeat(env, u.token);
  assert.equal(before.body.todaySeconds, 890);
  assert.equal(before.body.goalReached, false);

  advance(env, 30); // 00:00:10 on 03-11: 20s belong to 03-10, 10s to 03-11
  const after = await heartbeat(env, u.token);
  assert.equal(after.body.creditedSeconds, 30);
  assert.equal(after.body.todaySeconds, 10);
  assert.equal(after.body.goalReached, false); // today's goal
  assert.equal(after.body.justReachedGoal, true); // yesterday's goal claimed now
  assert.equal(after.body.coinsAwarded, 14); // streak 2 -> 10 + 2*2
  assert.deepEqual(after.body.streak, { current: 2, longest: 2 });
  assert.equal(after.body.coins, 14);

  const rows = db
    .prepare("SELECT day, active_seconds, goal_reached_at IS NOT NULL AS reached FROM daily_activity WHERE user_id = ? ORDER BY day")
    .all(u.id) as Array<{ day: string; active_seconds: number; reached: number }>;
  assert.deepEqual(
    rows.map((r) => [r.day, r.active_seconds, r.reached]),
    [
      ["2026-03-10", 910, 1],
      ["2026-03-11", 10, 0],
    ],
  );
  const txs = db.prepare("SELECT day, amount, reason FROM coin_transactions WHERE user_id = ?").all(u.id) as Array<{
    day: string;
    amount: number;
    reason: string;
  }>;
  assert.deepEqual(
    txs.map((t) => [t.day, t.amount, t.reason]),
    [["2026-03-10", 14, "daily_goal"]],
  );
  const user = db.prepare("SELECT last_streak_day FROM users WHERE id = ?").get(u.id) as { last_streak_day: string };
  assert.equal(user.last_streak_day, "2026-03-10");

  // Reaching today's goal later continues the streak (3).
  const today = (await reachGoal(env, u.token)).at(-1);
  assert.equal(today.goalReached, true);
  assert.equal(today.coinsAwarded, 16);
  assert.deepEqual(today.streak, { current: 3, longest: 3 });
});

test("dashboard shape with enrolled course progress", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env);
  const db = env.ctx.db;
  const course = db.prepare("SELECT id, title FROM courses ORDER BY id LIMIT 1").get() as { id: number; title: string };
  const topics = db.prepare("SELECT id FROM topics WHERE course_id = ? ORDER BY position").all(course.id) as Array<{
    id: number;
  }>;
  assert.ok(topics.length >= 2);
  const nowIso = env.clock.now.toISOString();
  db.prepare("INSERT INTO enrollments (user_id, course_id, enrolled_at) VALUES (?, ?, ?)").run(u.id, course.id, nowIso);
  db.prepare("INSERT INTO topic_progress (user_id, topic_id, best_score, completed_at) VALUES (?, ?, 100, ?)").run(
    u.id,
    topics[0].id,
    nowIso,
  );

  await beats(env, u.token, 3); // 60s today
  const res = await request(env.app).get("/api/dashboard").set(auth(u.token));
  assert.equal(res.status, 200);
  const b = res.body;
  assert.deepEqual(Object.keys(b).sort(), ["enrolledCourses", "leaderboard", "streak", "user", "weeklyStats"]);
  assert.equal(b.user.id, u.id);
  assert.equal(b.user.username, u.username);
  assert.equal(b.user.coins, 0);
  assert.equal(b.user.rank.key, "bronze");
  assert.equal(b.user.email, undefined);
  assert.deepEqual(b.streak, {
    current: 0,
    longest: 0,
    todaySeconds: 60,
    goalSeconds: 900,
    goalReached: false,
    remainingSeconds: 840,
  });
  assert.equal(b.enrolledCourses.length, 1);
  assert.equal(b.enrolledCourses[0].id, course.id);
  assert.equal(b.enrolledCourses[0].progressPercent, Math.floor(100 / topics.length));
  assert.equal(b.weeklyStats.days.length, 7);
  assert.equal(b.weeklyStats.days.at(-1).activeSeconds, 60);
  assert.ok(Array.isArray(b.leaderboard.top));
  assert.ok(b.leaderboard.top.length <= 5);
  assert.equal(b.leaderboard.me.position, 1);
});

test("dashboard leaderboard shows at most 5 entries", async () => {
  const env = makeTestEnv();
  const users = [];
  for (let i = 0; i < 7; i++) users.push(await registerUser(env));
  const res = await request(env.app).get("/api/dashboard").set(auth(users[0].token));
  assert.equal(res.body.leaderboard.top.length, 5);
});

test("weekly stats: zero-filled 7 days, growth null then numeric", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env);
  const today = dayKey(env.clock.now);

  let res = await request(env.app).get("/api/stats/weekly").set(auth(u.token));
  assert.equal(res.status, 200);
  assert.equal(res.body.days.length, 7);
  assert.equal(res.body.days[0].day, addDays(today, -6));
  assert.equal(res.body.days[6].day, today);
  for (const d of res.body.days) {
    assert.equal(d.activeSeconds, 0);
    assert.equal(d.coinsEarned, 0);
  }
  assert.deepEqual(res.body.totals, { activeSeconds: 0, coinsEarned: 0 });
  assert.deepEqual(res.body.previousWeek, { activeSeconds: 0, coinsEarned: 0 });
  assert.deepEqual(res.body.growthPercent, { activeSeconds: null, coinsEarned: null });

  const db = env.ctx.db;
  const nowIso = env.clock.now.toISOString();
  const addActivity = (day: string, sec: number) =>
    db.prepare("INSERT INTO daily_activity (user_id, day, active_seconds) VALUES (?, ?, ?)").run(u.id, day, sec);
  const addCoins = (day: string, amount: number, reason: string) =>
    db
      .prepare("INSERT INTO coin_transactions (user_id, amount, reason, day, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(u.id, amount, reason, day, nowIso);
  addActivity(addDays(today, -8), 100); // previous week
  addActivity(addDays(today, -13), 200); // previous week
  addActivity(addDays(today, -14), 5000); // outside both windows
  addActivity(addDays(today, -6), 400); // this week (oldest day)
  addActivity(today, 500);
  addCoins(addDays(today, -10), 20, "daily_goal");
  addCoins(addDays(today, -2), 12, "daily_goal");
  addCoins(addDays(today, -2), 5, "quiz_pass"); // other modules' coins count too

  res = await request(env.app).get("/api/stats/weekly").set(auth(u.token));
  assert.equal(res.body.days[0].activeSeconds, 400);
  assert.equal(res.body.days[4].coinsEarned, 17);
  assert.deepEqual(res.body.totals, { activeSeconds: 900, coinsEarned: 17 });
  assert.deepEqual(res.body.previousWeek, { activeSeconds: 300, coinsEarned: 20 });
  assert.deepEqual(res.body.growthPercent, { activeSeconds: 200, coinsEarned: -15 });
});

test("leaderboard ordering, ties, limit validation, no emails", async () => {
  const env = makeTestEnv();
  const a = await registerUser(env, "lb_a");
  const b = await registerUser(env, "lb_b");
  const c = await registerUser(env, "lb_c");
  const d = await registerUser(env, "lb_d");
  const setCoins = (id: number, coins: number) =>
    env.ctx.db.prepare("UPDATE users SET coins = ? WHERE id = ?").run(coins, id);
  setCoins(a.id, 50);
  setCoins(b.id, 320);
  setCoins(c.id, 320);
  setCoins(d.id, 0);

  const res = await request(env.app).get("/api/leaderboard").set(auth(a.token));
  assert.equal(res.status, 200);
  assert.deepEqual(
    res.body.entries.map((e: { username: string; position: number }) => [e.username, e.position]),
    [
      ["lb_b", 1],
      ["lb_c", 1],
      ["lb_a", 3],
      ["lb_d", 4],
    ],
  );
  assert.deepEqual(res.body.entries[0].rank, { key: "gold", name: "Oltin" });
  assert.deepEqual(Object.keys(res.body.entries[0]).sort(), [
    "coins",
    "displayName",
    "position",
    "rank",
    "userId",
    "username",
  ]);
  assert.ok(!JSON.stringify(res.body).includes("@test.uz"));
  assert.equal(res.body.me.position, 3);
  assert.equal(res.body.me.coins, 50);
  assert.equal(res.body.me.rank.key, "bronze");

  const tieMe = await request(env.app).get("/api/leaderboard").set(auth(c.token));
  assert.equal(tieMe.body.me.position, 1);

  const limited = await request(env.app).get("/api/leaderboard?limit=2").set(auth(d.token));
  assert.equal(limited.body.entries.length, 2);
  assert.equal(limited.body.me.position, 4);

  for (const bad of ["0", "101", "abc", "1.5"]) {
    const r = await request(env.app).get(`/api/leaderboard?limit=${bad}`).set(auth(a.token));
    assert.equal(r.status, 400, bad);
  }
  const max = await request(env.app).get("/api/leaderboard?limit=100").set(auth(a.token));
  assert.equal(max.status, 200);
});

test("rank changes when coins cross 100", async () => {
  const env = makeTestEnv();
  setAchievementsEnabled(env.ctx, false); // exact daily-goal coins; the rank achievement would add more
  const u = await registerUser(env);
  env.ctx.db.prepare("UPDATE users SET coins = 95 WHERE id = ?").run(u.id);
  const before = await heartbeat(env, u.token);
  assert.equal(before.body.rank.key, "bronze");
  assert.equal(before.body.rank.next.key, "silver");
  assert.equal(before.body.rank.next.coinsNeeded, 5);
  advance(env, 30);
  const last = (await beats(env, u.token, 30)).at(-1);
  assert.equal(last.coinsAwarded, 12);
  assert.equal(last.coins, 107);
  assert.equal(last.rank.key, "silver");
  assert.equal(last.rank.name, "Kumush");
  const dash = await request(env.app).get("/api/dashboard").set(auth(u.token));
  assert.equal(dash.body.user.rank.key, "silver");
});

test("ranks endpoint lists Bronza -> Olmos", async () => {
  const env = makeTestEnv();
  const u = await registerUser(env);
  const res = await request(env.app).get("/api/ranks").set(auth(u.token));
  assert.equal(res.status, 200);
  assert.deepEqual(
    res.body.ranks.map((r: { name: string; minCoins: number }) => [r.name, r.minCoins]),
    [
      ["Bronza", 0],
      ["Kumush", 100],
      ["Oltin", 300],
      ["Platina", 700],
      ["Olmos", 1500],
    ],
  );
});
