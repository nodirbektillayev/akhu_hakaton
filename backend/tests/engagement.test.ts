import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { seedAiAgentsCourse } from "../src/db/seed-ai-agents.ts";
import { awardCoins, coinBalance, spendCoins } from "../src/lib/coins.ts";
import { dayKey } from "../src/lib/time.ts";
import { setAchievementsEnabled } from "../src/modules/achievements/service.ts";
import { seededRng, setBattleRng } from "../src/modules/battle/bot.ts";
import { finalizeWeek, weekStart, zoneFor } from "../src/modules/engagement/league.ts";
import {
  CHEST_COINS,
  QUEST_TEMPLATES,
  TIER_REWARD,
  handleLearningEvent,
  pickQuests,
} from "../src/modules/engagement/quests.ts";
import { tx } from "../src/db/index.ts";
import { advance, auth, makeTestEnv, registerUser, type TestEnv } from "./helpers.ts";

// ---------------------------------------------------------------- helpers

/** Env with achievements off, so coin balances only reflect what these tests do. */
function env0(start?: Date): TestEnv {
  const env = makeTestEnv({ start });
  setAchievementsEnabled(env.ctx, false);
  return env;
}

const at = (iso: string) => new Date(iso);

/** Replace the user's quests for `day` with the given template codes (slot = order). */
function setQuests(env: TestEnv, userId: number, day: string, codes: string[]) {
  env.ctx.db.prepare("DELETE FROM user_quests WHERE user_id = ? AND day = ?").run(userId, day);
  codes.forEach((code, slot) => {
    const t = QUEST_TEMPLATES.find((q) => q.code === code);
    assert.ok(t, code);
    env.ctx.db
      .prepare(
        "INSERT INTO user_quests (user_id, day, slot, code, target, reward, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(userId, day, slot, code, t.target, TIER_REWARD[t.tier], env.clock.now.toISOString());
  });
}

async function getQuests(env: TestEnv, token: string) {
  const res = await request(env.app).get("/api/quests/today").set(auth(token));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

const questByCode = (body: { quests: Array<{ code: string; id: number; progress: number; completed: boolean; claimed: boolean }> }, code: string) =>
  body.quests.find((q) => q.code === code)!;

const claim = (env: TestEnv, token: string, id: number) =>
  request(env.app).post(`/api/quests/${id}/claim`).set(auth(token));

const users = (env: TestEnv, id: number) =>
  env.ctx.db.prepare("SELECT coins, coins_spent, current_streak, last_streak_day FROM users WHERE id = ?").get(id) as {
    coins: number;
    coins_spent: number;
    current_streak: number;
    last_streak_day: string | null;
  };

const heartbeat = (env: TestEnv, token: string) => request(env.app).post("/api/activity/heartbeat").set(auth(token));

async function beats(env: TestEnv, token: string, count: number) {
  let last;
  for (let i = 0; i < count; i++) {
    if (i > 0) advance(env, 30);
    last = await heartbeat(env, token);
    assert.equal(last.status, 200, JSON.stringify(last.body));
  }
  return last!.body;
}

/** Cold start + 30 x 30 s = 900 s: today's goal. */
const reachGoal = (env: TestEnv, token: string) => beats(env, token, 31);

function give(env: TestEnv, userId: number, coins: number, day?: string) {
  tx(env.ctx.db, () => awardCoins(env.ctx.db, userId, coins, "achievement", env.clock.now, day));
}

function setFreezes(env: TestEnv, userId: number, n: number) {
  env.ctx.db
    .prepare(
      `INSERT INTO user_items (user_id, item_id, quantity, acquired_at) VALUES (?, 'streak_freeze', ?, ?)
       ON CONFLICT (user_id, item_id) DO UPDATE SET quantity = excluded.quantity`,
    )
    .run(userId, n, env.clock.now.toISOString());
}

const freezes = (env: TestEnv, userId: number) =>
  (
    env.ctx.db.prepare("SELECT quantity FROM user_items WHERE user_id = ? AND item_id = 'streak_freeze'").get(userId) as
      | { quantity: number }
      | undefined
  )?.quantity ?? 0;

function firstCourseId(env: TestEnv): number {
  return (env.ctx.db.prepare("SELECT id FROM courses ORDER BY id LIMIT 1").get() as { id: number }).id;
}

const nonce = (() => {
  let n = 0;
  return () => `nonce-${Date.now()}-${++n}`;
})();

// ---------------------------------------------------------------- quest picking

test("pickQuests: deterministic, one per tier, distinct families, respects capabilities", () => {
  const full = { enrolled: true, courseAvailable: true };
  const a = pickQuests(7, "2026-03-10", full);
  assert.deepEqual(
    pickQuests(7, "2026-03-10", full).map((t) => t.code),
    a.map((t) => t.code),
  );
  assert.deepEqual(
    a.map((t) => t.tier),
    ["easy", "medium", "hard"],
  );
  assert.equal(new Set(a.map((t) => t.family)).size, 3);

  // Variety across users/days.
  const seen = new Set<string>();
  for (let u = 1; u <= 40; u++) for (const t of pickQuests(u, "2026-03-10", full)) seen.add(t.code);
  assert.ok(seen.size >= 8, `only ${seen.size} templates used`);

  // No course: nothing that needs enrollment, ever.
  for (let u = 1; u <= 60; u++) {
    for (const day of ["2026-03-10", "2026-03-11", "2026-03-12"]) {
      const picked = pickQuests(u, day, { enrolled: false, courseAvailable: true });
      assert.equal(picked.length, 3);
      assert.equal(new Set(picked.map((t) => t.family)).size, 3, picked.map((t) => t.code).join(","));
      for (const t of picked) assert.notEqual(t.needs, "enrolled", t.code);
    }
  }
  // Enrolled in every course: never the enroll quest.
  for (let u = 1; u <= 60; u++) {
    for (const t of pickQuests(u, "2026-03-10", { enrolled: true, courseAvailable: false })) {
      assert.notEqual(t.code, "enroll_1");
    }
  }
});

// ---------------------------------------------------------------- quests API

test("quests: auth required", async () => {
  const env = env0();
  for (const [m, p] of [
    ["get", "/api/quests/today"],
    ["post", "/api/quests/1/claim"],
    ["get", "/api/shop"],
    ["post", "/api/shop/buy"],
    ["post", "/api/shop/equip"],
    ["get", "/api/me/cosmetics"],
    ["get", "/api/leagues/current"],
  ] as const) {
    assert.equal((await request(env.app)[m](p)).status, 401, p);
  }
});

test("quests: 3 per day, stable within the day, new set after Tashkent midnight", async () => {
  // 2026-03-10 18:59:00Z = 23:59 Tashkent
  const env = env0(at("2026-03-10T18:59:00Z"));
  const u = await registerUser(env);
  const first = await getQuests(env, u.token);
  assert.equal(first.day, "2026-03-10");
  assert.equal(first.resetsAt, "2026-03-10T19:00:00.000Z");
  assert.equal(first.quests.length, 3);
  assert.deepEqual(
    first.quests.map((q: { tier: string }) => q.tier),
    ["easy", "medium", "hard"],
  );
  assert.deepEqual(
    first.quests.map((q: { reward: number }) => q.reward),
    [5, 10, 15],
  );
  for (const q of first.quests) {
    assert.equal(q.progress, 0);
    assert.equal(q.claimed, false);
    // Fresh user is not enrolled anywhere.
    assert.notEqual(QUEST_TEMPLATES.find((t) => t.code === q.code)?.needs, "enrolled", q.code);
  }
  assert.deepEqual(first.chest, { coins: CHEST_COINS, claimed: false, claimedCount: 0, total: 3 });

  const again = await getQuests(env, u.token);
  assert.deepEqual(
    again.quests.map((q: { id: number }) => q.id),
    first.quests.map((q: { id: number }) => q.id),
  );

  advance(env, 60); // 00:00 Tashkent, next day
  const next = await getQuests(env, u.token);
  assert.equal(next.day, "2026-03-11");
  assert.equal(next.resetsAt, "2026-03-11T19:00:00.000Z");
  for (const q of next.quests) assert.ok(!first.quests.some((f: { id: number }) => f.id === q.id));
});

test("quests: event progress, claim once, chest once, concurrent double claim", async () => {
  const env = env0();
  const u = await registerUser(env);
  const day = dayKey(env.clock.now);
  await getQuests(env, u.token); // generate, then pin a known set
  setQuests(env, u.id, day, ["message_1", "battle_1", "game_3"]);

  let body = await getQuests(env, u.token);
  const msg = questByCode(body, "message_1");
  const game = questByCode(body, "game_3");
  const battle = questByCode(body, "battle_1");

  // Not complete yet
  let res = await claim(env, u.token, msg.id);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, "QUEST_NOT_COMPLETE");

  env.ctx.bus.emit("learning:event", { userId: u.id, kind: "message_sent" });
  env.ctx.bus.emit("learning:event", { userId: u.id, kind: "mini_game_finished" });
  env.ctx.bus.emit("learning:event", { userId: u.id, kind: "mini_game_finished" });
  env.ctx.bus.emit("learning:event", { userId: u.id, kind: "video_watched" }); // not in today's set
  body = await getQuests(env, u.token);
  assert.equal(questByCode(body, "message_1").progress, 1);
  assert.equal(questByCode(body, "message_1").completed, true);
  assert.equal(questByCode(body, "game_3").progress, 2);
  assert.equal(questByCode(body, "game_3").completed, false);

  // Progress is capped at the target.
  env.ctx.bus.emit("learning:event", { userId: u.id, kind: "message_sent", amount: 5 });
  assert.equal(questByCode(await getQuests(env, u.token), "message_1").progress, 1);

  // Completion notification (once)
  const notes = env.ctx.db
    .prepare("SELECT title FROM notifications WHERE user_id = ? AND kind = 'quest'")
    .all(u.id) as Array<{ title: string }>;
  assert.equal(notes.length, 1);
  assert.match(notes[0].title, /Hamjamiyatda/);

  // Concurrent double claim: exactly one wins.
  const coinsBefore = users(env, u.id).coins;
  const [r1, r2] = await Promise.all([claim(env, u.token, msg.id), claim(env, u.token, msg.id)]);
  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [200, 409]);
  const loser = r1.status === 409 ? r1 : r2;
  assert.equal(loser.body.error.code, "QUEST_ALREADY_CLAIMED");
  assert.equal(users(env, u.id).coins, coinsBefore + TIER_REWARD.easy);
  const winner = r1.status === 200 ? r1 : r2;
  assert.equal(winner.body.coinsAwarded, 5);
  assert.equal(winner.body.chestOpened, false);

  // Another user's quest id is a 404.
  const other = await registerUser(env);
  assert.equal((await claim(env, other.token, game.id)).status, 404);

  // Finish the rest -> chest pays once with the last claim.
  env.ctx.bus.emit("learning:event", { userId: u.id, kind: "mini_game_finished" });
  env.ctx.bus.emit("learning:event", { userId: u.id, kind: "battle_finished" });
  res = await claim(env, u.token, game.id);
  assert.equal(res.status, 200);
  assert.equal(res.body.chestOpened, false);
  res = await claim(env, u.token, battle.id);
  assert.equal(res.status, 200);
  assert.equal(res.body.coinsAwarded, TIER_REWARD.medium + CHEST_COINS);
  assert.equal(res.body.chestOpened, true);
  assert.deepEqual(res.body.chest, { coins: CHEST_COINS, claimed: true, claimedCount: 3, total: 3 });
  assert.equal(users(env, u.id).coins, coinsBefore + 5 + 15 + 10 + CHEST_COINS);
  const questTx = env.ctx.db
    .prepare("SELECT amount FROM coin_transactions WHERE user_id = ? AND reason = 'quest' ORDER BY id")
    .all(u.id) as Array<{ amount: number }>;
  assert.deepEqual(
    questTx.map((r) => r.amount),
    [5, 15, 10, CHEST_COINS],
  );
  assert.equal((await claim(env, u.token, battle.id)).status, 409);
});

test("quests: yesterday's quest cannot be claimed after Tashkent midnight", async () => {
  const env = env0(at("2026-03-10T18:58:00Z")); // 23:58 Tashkent
  const u = await registerUser(env);
  await getQuests(env, u.token);
  setQuests(env, u.id, "2026-03-10", ["message_1", "battle_1", "game_3"]);
  env.ctx.bus.emit("learning:event", { userId: u.id, kind: "message_sent" });
  const id = questByCode(await getQuests(env, u.token), "message_1").id;
  advance(env, 120); // 00:00 next day
  const res = await claim(env, u.token, id);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, "QUEST_EXPIRED");
  // An event right after midnight counts for the new day, not the old one.
  const today = await getQuests(env, u.token);
  assert.equal(today.day, "2026-03-11");
});

test("quests: reading minutes come from heartbeats (active_minutes / daily_activity)", async () => {
  const env = env0();
  const u = await registerUser(env);
  const day = dayKey(env.clock.now);
  await getQuests(env, u.token);
  setQuests(env, u.id, day, ["read_5", "game_1", "read_30"]);
  const seen: number[] = [];
  env.ctx.bus.on("learning:event", (e) => {
    if (e.userId === u.id && e.kind === "active_minutes") seen.push(e.amount);
  });
  await beats(env, u.token, 11); // cold start + 10 x 30 s = 300 s = 5 min
  assert.equal(
    seen.reduce((s, n) => s + n, 0),
    5,
  );
  const body = await getQuests(env, u.token);
  assert.equal(questByCode(body, "read_5").progress, 5);
  assert.equal(questByCode(body, "read_5").completed, true);
  assert.equal(questByCode(body, "read_30").progress, 5);
  const res = await claim(env, u.token, questByCode(body, "read_5").id);
  assert.equal(res.status, 200);
});

test("quests: enroll quest is state-based", async () => {
  const env = env0();
  const u = await registerUser(env);
  const day = dayKey(env.clock.now);
  await getQuests(env, u.token);
  setQuests(env, u.id, day, ["enroll_1", "game_1", "read_30"]);
  const courseId = firstCourseId(env);
  await request(env.app).post(`/api/courses/${courseId}/enroll`).set(auth(u.token)).expect(201);
  const q = questByCode(await getQuests(env, u.token), "enroll_1");
  assert.equal(q.completed, true);
  assert.equal((await claim(env, u.token, q.id)).status, 200);
});

test("quests: real hooks — community message, video watched, battle finished/won", async () => {
  const env = env0();
  setBattleRng(env.ctx, seededRng(42));
  const courseId = seedAiAgentsCourse(env.ctx.db, env.clock.now);
  const topicId = (
    env.ctx.db.prepare("SELECT id, duration_sec FROM topics WHERE course_id = ? ORDER BY position LIMIT 1").get(courseId) as {
      id: number;
    }
  ).id;
  const u = await registerUser(env);
  await request(env.app).post(`/api/courses/${courseId}/enroll`).set(auth(u.token)).expect(201);
  const day = dayKey(env.clock.now);
  await getQuests(env, u.token);
  setQuests(env, u.id, day, ["watch_1", "message_3", "battle_win"]);

  // message_sent from the community write path
  const channel = (env.ctx.db.prepare("SELECT id FROM channels WHERE course_id = ? ORDER BY position LIMIT 1").get(courseId) as
    | { id: number }
    | undefined)!;
  await request(env.app).post(`/api/channels/${channel.id}/messages`).set(auth(u.token)).send({ body: "Salom!" }).expect(201);

  // video_watched (only the first time)
  await request(env.app).get(`/api/courses/${courseId}/topics/${topicId}`).set(auth(u.token)).expect(200);
  const duration = (env.ctx.db.prepare("SELECT duration_sec FROM topics WHERE id = ?").get(topicId) as { duration_sec: number })
    .duration_sec;
  advance(env, Math.ceil(duration * 0.6));
  await request(env.app).post(`/api/topics/${topicId}/watched`).set(auth(u.token)).expect(200);
  await request(env.app).post(`/api/topics/${topicId}/watched`).set(auth(u.token)).expect(200);

  // a won battle
  const start = await request(env.app).post(`/api/topics/${topicId}/battles`).set(auth(u.token)).send({ difficulty: "easy" });
  assert.equal(start.status, 201, JSON.stringify(start.body));
  const battleId = start.body.battle.id;
  const key = (
    JSON.parse(
      (env.ctx.db.prepare("SELECT questions_json FROM battles WHERE id = ?").get(battleId) as { questions_json: string })
        .questions_json,
    ) as Array<{ correctIndex: number }>
  ).map((q) => q.correctIndex);
  let last;
  for (let i = 0; i < key.length; i++) {
    advance(env, 1);
    last = await request(env.app).post(`/api/battles/${battleId}/answer`).set(auth(u.token)).send({ index: i, answer: key[i] });
    assert.equal(last.status, 200, JSON.stringify(last.body));
  }
  assert.equal(last!.body.battle.result.outcome, "win");

  const body = await getQuests(env, u.token);
  assert.equal(questByCode(body, "message_3").progress, 1);
  assert.equal(questByCode(body, "watch_1").progress, 1);
  assert.equal(questByCode(body, "watch_1").completed, true);
  assert.equal(questByCode(body, "battle_win").completed, true);
});

test("quests: listener never throws (unknown user, inside an open transaction, bad payload)", async () => {
  const env = env0();
  const u = await registerUser(env);
  assert.doesNotThrow(() => env.ctx.bus.emit("learning:event", { userId: 999999, kind: "message_sent" }));
  assert.doesNotThrow(() => env.ctx.bus.emit("learning:event", null));
  // Emitted (wrongly) from inside a transaction: runs in a savepoint, no nested BEGIN error.
  tx(env.ctx.db, () => {
    handleLearningEvent(env.ctx, { userId: u.id, kind: "message_sent" });
  });
  const rows = env.ctx.db.prepare("SELECT COUNT(*) AS n FROM user_quests WHERE user_id = ?").get(u.id) as { n: number };
  assert.equal(rows.n, 3);
  assert.equal(
    (env.ctx.db.prepare("SELECT COUNT(*) AS n FROM user_quests WHERE user_id = 999999").get() as { n: number }).n,
    0,
  );
});

// ---------------------------------------------------------------- coins

test("spendCoins: never negative, negative row, lifetime coins (rank) untouched", async () => {
  const env = env0();
  const u = await registerUser(env);
  give(env, u.id, 40);
  const db = env.ctx.db;
  assert.equal(
    tx(db, () => spendCoins(db, u.id, 50, "shop_purchase", env.clock.now)),
    false,
  );
  assert.equal(coinBalance(db, u.id), 40);
  assert.equal(
    tx(db, () => spendCoins(db, u.id, 40, "shop_purchase", env.clock.now)),
    true,
  );
  assert.equal(coinBalance(db, u.id), 0);
  assert.equal(
    tx(db, () => spendCoins(db, u.id, 1, "shop_purchase", env.clock.now)),
    false,
  );
  assert.throws(() => spendCoins(db, u.id, 0, "shop_purchase", env.clock.now));
  assert.throws(() => spendCoins(db, u.id, 2.5, "shop_purchase", env.clock.now));
  assert.deepEqual(
    db.prepare("SELECT amount, reason FROM coin_transactions WHERE user_id = ? ORDER BY id").all(u.id).map((r) => ({ ...r })),
    [
      { amount: 40, reason: "achievement" },
      { amount: -40, reason: "shop_purchase" },
    ],
  );
  const row = users(env, u.id);
  assert.equal(row.coins, 40); // lifetime earned: rank keeps it
  assert.equal(row.coins_spent, 40);

  // Rank / leaderboard / weekly stats still count earned coins only.
  const lb = await request(env.app).get("/api/leaderboard").set(auth(u.token));
  assert.equal(lb.body.me.coins, 40);
  const weekly = await request(env.app).get("/api/stats/weekly").set(auth(u.token));
  assert.equal(weekly.body.totals.coinsEarned, 40);
});

// ---------------------------------------------------------------- shop

test("shop: listing, insufficient coins, freeze max 2, double-click replay, nonce misuse", async () => {
  const env = env0();
  const u = await registerUser(env);
  let res = await request(env.app).get("/api/shop").set(auth(u.token));
  assert.equal(res.status, 200);
  assert.equal(res.body.balance, 0);
  const freezeItem = res.body.items.find((i: { id: string }) => i.id === "streak_freeze");
  assert.equal(freezeItem.price, 50);
  assert.equal(freezeItem.maxOwned, 2);
  assert.equal(freezeItem.blockedReason, "insufficient_coins");
  const frames = res.body.items.filter((i: { kind: string }) => i.kind === "frame");
  assert.ok(frames.length >= 3 && frames.length <= 4);
  for (const f of frames) assert.ok(f.price >= 30 && f.price <= 120);

  const buy = (itemId: string, n = nonce()) =>
    request(env.app).post("/api/shop/buy").set(auth(u.token)).send({ itemId, nonce: n });

  res = await buy("streak_freeze");
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, "INSUFFICIENT_COINS");
  assert.equal((await buy("nope")).status, 404);
  assert.equal(
    (await request(env.app).post("/api/shop/buy").set(auth(u.token)).send({ itemId: "streak_freeze" })).status,
    400,
  );

  give(env, u.id, 200);
  // Double-click: same nonce twice in parallel -> one charge.
  const n1 = nonce();
  const [a, b] = await Promise.all([buy("streak_freeze", n1), buy("streak_freeze", n1)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 201]);
  assert.equal(a.body.purchase.id, b.body.purchase.id);
  assert.equal(coinBalance(env.ctx.db, u.id), 150);
  assert.equal(freezes(env, u.id), 1);
  // Same nonce for a different item is rejected.
  assert.equal((await buy("frame_sky", n1)).body.error.code, "NONCE_REUSED");

  res = await buy("streak_freeze");
  assert.equal(res.status, 201);
  assert.equal(res.body.shop.streakFreeze.owned, 2);
  res = await buy("streak_freeze");
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, "MAX_OWNED");
  assert.equal(coinBalance(env.ctx.db, u.id), 100);
  assert.equal(users(env, u.id).coins, 200); // rank unaffected

  // Concurrent different-nonce buys can never overdraw: 100 coins, 4 x 30-coin... frames differ, so
  // try two 60+90 frames at once with only 100 coins: exactly one succeeds.
  const [f1, f2] = await Promise.all([buy("frame_emerald"), buy("frame_sunset")]);
  assert.deepEqual([f1.status, f2.status].sort(), [201, 409]);
  assert.ok(coinBalance(env.ctx.db, u.id) >= 0);
  const sum = env.ctx.db.prepare("SELECT SUM(amount) AS s FROM coin_transactions WHERE user_id = ?").get(u.id) as { s: number };
  assert.equal(sum.s, coinBalance(env.ctx.db, u.id));
});

test("shop: frames — buy once, equip, unequip, cosmetics, league shows frame", async () => {
  const env = env0();
  const u = await registerUser(env);
  give(env, u.id, 100);
  const buy = (itemId: string) => request(env.app).post("/api/shop/buy").set(auth(u.token)).send({ itemId, nonce: nonce() });
  const equip = (itemId: string | null) => request(env.app).post("/api/shop/equip").set(auth(u.token)).send({ itemId });

  assert.equal((await equip("frame_sky")).body.error.code, "NOT_OWNED");
  assert.equal((await equip("streak_freeze")).body.error.code, "NOT_A_FRAME");
  assert.equal((await buy("frame_sky")).status, 201);
  assert.equal((await buy("frame_sky")).body.error.code, "ALREADY_OWNED");
  let res = await equip("frame_sky");
  assert.equal(res.status, 200);
  assert.equal(res.body.equippedFrame, "frame_sky");
  assert.equal(res.body.items.find((i: { id: string }) => i.id === "frame_sky").equipped, true);

  res = await request(env.app).get("/api/me/cosmetics").set(auth(u.token));
  assert.deepEqual(res.body, { equippedFrame: "frame_sky", ownedFrames: ["frame_sky"], streakFreezes: 0 });

  res = await request(env.app).get("/api/leagues/current").set(auth(u.token));
  assert.equal(res.body.entries[0].frame, "frame_sky");

  res = await equip(null);
  assert.equal(res.body.equippedFrame, null);
});

// ---------------------------------------------------------------- streak freeze

/** Day N of the scenario at 11:00 Tashkent. */
const dayAt = (n: number) => at(`2026-03-${String(9 + n).padStart(2, "0")}T06:00:00Z`);

async function streakUser() {
  const env = env0(dayAt(1));
  const u = await registerUser(env);
  return { env, u };
}

async function onDay(env: TestEnv, token: string, n: number, goal = true) {
  env.clock.now = dayAt(n);
  return goal ? reachGoal(env, token) : beats(env, token, 2);
}

test("streak freeze: one missed day is bridged and the freeze consumed", async () => {
  const { env, u } = await streakUser();
  await onDay(env, u.token, 1);
  setFreezes(env, u.id, 1);
  // Day 2 missed. First heartbeat on day 3 already shows the streak alive.
  env.clock.now = dayAt(3);
  const first = (await heartbeat(env, u.token)).body;
  assert.deepEqual(first.streak, { current: 1, longest: 1 });
  assert.equal(freezes(env, u.id), 0);
  const last = await reachGoal(env, u.token);
  assert.deepEqual(last.streak, { current: 2, longest: 2 });
  assert.deepEqual(
    env.ctx.db.prepare("SELECT day FROM streak_freeze_uses WHERE user_id = ?").all(u.id).map((r) => ({ ...r })),
    [{ day: "2026-03-11" }],
  );
  const note = env.ctx.db
    .prepare("SELECT title FROM notifications WHERE user_id = ? AND kind = 'streak_freeze'")
    .get(u.id) as { title: string };
  assert.match(note.title, /muzlatgich/);
  // The shop reports the use.
  const shop = await request(env.app).get("/api/shop").set(auth(u.token));
  assert.deepEqual(shop.body.streakFreeze, { owned: 0, max: 2, recentUses: ["2026-03-11"] });
});

test("streak freeze: without a freeze one missed day resets the streak", async () => {
  const { env, u } = await streakUser();
  await onDay(env, u.token, 1);
  await onDay(env, u.token, 2);
  const last = await onDay(env, u.token, 4);
  assert.deepEqual(last.streak, { current: 1, longest: 2 });
});

test("streak freeze: two missed days break the streak and keep the freezes", async () => {
  const { env, u } = await streakUser();
  await onDay(env, u.token, 1);
  await onDay(env, u.token, 2);
  setFreezes(env, u.id, 2);
  const last = await onDay(env, u.token, 5); // days 3 and 4 missed
  assert.deepEqual(last.streak, { current: 1, longest: 2 });
  assert.equal(freezes(env, u.id), 2);
});

test("streak freeze: two consecutive missed days break it even when the app was opened in between", async () => {
  const { env, u } = await streakUser();
  await onDay(env, u.token, 1);
  setFreezes(env, u.id, 2);
  await onDay(env, u.token, 3, false); // day 2 missed -> freeze used; day 3 opened but goal missed
  assert.equal(freezes(env, u.id), 1);
  const last = await onDay(env, u.token, 4);
  assert.deepEqual(last.streak, { current: 1, longest: 1 });
  assert.equal(freezes(env, u.id), 1);
});

test("streak freeze: not used when not needed", async () => {
  const { env, u } = await streakUser();
  setFreezes(env, u.id, 2);
  await onDay(env, u.token, 1); // no streak yet: nothing to protect
  await onDay(env, u.token, 2);
  const last = await onDay(env, u.token, 3);
  assert.deepEqual(last.streak, { current: 3, longest: 3 });
  assert.equal(freezes(env, u.id), 2);
});

test("streak freeze: two freezes cover two separate misses", async () => {
  const { env, u } = await streakUser();
  await onDay(env, u.token, 1);
  setFreezes(env, u.id, 2);
  await onDay(env, u.token, 3); // day 2 missed
  const last = await onDay(env, u.token, 5); // day 4 missed
  assert.deepEqual(last.streak, { current: 3, longest: 3 });
  assert.equal(freezes(env, u.id), 0);
  assert.equal(
    (env.ctx.db.prepare("SELECT COUNT(*) AS n FROM streak_freeze_uses WHERE user_id = ?").get(u.id) as { n: number }).n,
    2,
  );
});

test("streak freeze: a heartbeat crossing midnight completes yesterday first (no freeze used)", async () => {
  const { env, u } = await streakUser();
  await onDay(env, u.token, 1);
  setFreezes(env, u.id, 1);
  // Day 2: 23:45:00 Tashkent; 30 beats later is exactly 00:00 of day 3, and that last
  // beat's 30 s still belong to day 2, which reaches 900 s.
  env.clock.now = at("2026-03-11T18:45:00Z");
  const last = await beats(env, u.token, 31);
  assert.equal(dayKey(env.clock.now), "2026-03-12");
  assert.equal(last.justReachedGoal, true);
  assert.deepEqual(last.streak, { current: 2, longest: 2 });
  assert.equal(freezes(env, u.id), 1);
});

// ---------------------------------------------------------------- league

test("league: week helpers", () => {
  assert.equal(weekStart("2026-03-09"), "2026-03-09"); // Monday
  assert.equal(weekStart("2026-03-10"), "2026-03-09");
  assert.equal(weekStart("2026-03-15"), "2026-03-09"); // Sunday
  assert.equal(weekStart("2026-03-16"), "2026-03-16");
  assert.equal(weekStart("2026-03-01"), "2026-02-23"); // across a month
  assert.equal(zoneFor(1), "podium");
  assert.equal(zoneFor(3), "podium");
  assert.equal(zoneFor(4), "promotion");
  assert.equal(zoneFor(11), null);
  assert.equal(zoneFor(null), null);
});

test("league: earned-this-week ranking, Tashkent week boundaries, spending ignored", async () => {
  // Tuesday 2026-03-10 11:00 Tashkent
  const env = env0();
  const a = await registerUser(env);
  const b = await registerUser(env);
  const c = await registerUser(env);
  const d = await registerUser(env);
  give(env, a.id, 30, "2026-03-09"); // Monday: this week
  give(env, b.id, 50, "2026-03-10");
  give(env, c.id, 500, "2026-03-08"); // Sunday: last week
  give(env, c.id, 10, "2026-03-10");
  give(env, d.id, 30, "2026-03-10"); // ties with a, later -> below a
  tx(env.ctx.db, () => spendCoins(env.ctx.db, b.id, 45, "shop_purchase", env.clock.now));

  const res = await request(env.app).get("/api/leagues/current").set(auth(d.token));
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.week, {
    start: "2026-03-09",
    end: "2026-03-15",
    endsAt: "2026-03-15T19:00:00.000Z",
    daysLeft: 6,
  });
  assert.deepEqual(
    res.body.entries.map((e: { userId: number; coins: number; position: number; zone: string | null }) => [
      e.userId,
      e.coins,
      e.position,
      e.zone,
    ]),
    [
      [b.id, 50, 1, "podium"],
      [a.id, 30, 2, "podium"],
      [d.id, 30, 3, "podium"],
      [c.id, 10, 4, "promotion"],
    ],
  );
  assert.deepEqual(res.body.me, { position: 3, coins: 30, zone: "podium" });
  assert.equal(res.body.participants, 4);
  assert.equal(res.body.entries.find((e: { isMe: boolean }) => e.isMe).userId, d.id);
  // Last week (c's 500 on Sunday 03-08) was finalized lazily by this request; d was not in it.
  assert.deepEqual(res.body.lastWeek, { week: "2026-03-02", position: null, coins: 0, finalized: true });
  const cLeague = await request(env.app).get("/api/leagues/current").set(auth(c.token));
  assert.deepEqual(cLeague.body.badges, [{ week: "2026-03-02", position: 1, coins: 500 }]);

  // Sunday 23:59 vs Monday 00:00 Tashkent
  env.clock.now = at("2026-03-15T18:59:00Z");
  assert.equal((await request(env.app).get("/api/leagues/current").set(auth(a.token))).body.week.daysLeft, 1);
  give(env, a.id, 100); // Sunday -> this week
  env.clock.now = at("2026-03-15T19:00:00Z");
  give(env, b.id, 7); // Monday -> next week
  const next = await request(env.app).get("/api/leagues/current").set(auth(b.token));
  assert.equal(next.body.week.start, "2026-03-16");
  assert.equal(next.body.week.daysLeft, 7);
  assert.deepEqual(
    next.body.entries.map((e: { userId: number; coins: number }) => [e.userId, e.coins]),
    [[b.id, 7]],
  );
  assert.deepEqual(next.body.lastWeek, { week: "2026-03-09", position: 2, coins: 50, finalized: false });
  const userA = await request(env.app).get("/api/leagues/current").set(auth(a.token));
  assert.deepEqual(userA.body.me, { position: null, coins: 0, zone: null });
});

test("league: week end awards the podium once, lazily, after the grace window", async () => {
  const env = env0(at("2026-03-12T06:00:00Z")); // Thursday
  const ids: Array<{ token: string; id: number }> = [];
  for (let i = 0; i < 5; i++) {
    const u = await registerUser(env);
    ids.push(u);
    give(env, u.id, 10 * (i + 1));
  }
  // Within 2 minutes of Monday 00:00 Tashkent: not finalized yet (a heartbeat may still credit Sunday).
  env.clock.now = at("2026-03-15T19:01:00Z");
  let res = await request(env.app).get("/api/leagues/current").set(auth(ids[0].token));
  assert.equal(res.body.lastWeek.finalized, false);
  assert.equal(
    (env.ctx.db.prepare("SELECT COUNT(*) AS n FROM league_awards").get() as { n: number }).n,
    0,
  );

  env.clock.now = at("2026-03-15T19:10:00Z");
  const [r1, r2] = await Promise.all([
    request(env.app).get("/api/leagues/current").set(auth(ids[4].token)),
    request(env.app).get("/api/leagues/current").set(auth(ids[3].token)),
  ]);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.deepEqual(r1.body.badges, [{ week: "2026-03-09", position: 1, coins: 50 }]);
  assert.deepEqual(r1.body.lastWeek, { week: "2026-03-09", position: 1, coins: 50, finalized: true });
  assert.equal(finalizeWeek(env.ctx, "2026-03-09"), false);
  const awards = env.ctx.db.prepare("SELECT user_id, position FROM league_awards ORDER BY position").all() as Array<{
    user_id: number;
    position: number;
  }>;
  assert.deepEqual(
    awards.map((r) => [r.user_id, r.position]),
    [
      [ids[4].id, 1],
      [ids[3].id, 2],
      [ids[2].id, 3],
    ],
  );
  const notes = env.ctx.db.prepare("SELECT user_id, title FROM notifications WHERE kind = 'league' ORDER BY user_id").all() as Array<{
    user_id: number;
    title: string;
  }>;
  assert.equal(notes.length, 3);
  assert.ok(notes.some((n) => n.user_id === ids[4].id && n.title.includes("1-o'rin")));
  res = await request(env.app).get("/api/leagues/current").set(auth(ids[0].token));
  assert.deepEqual(res.body.badges, []);
  assert.equal(
    (env.ctx.db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'league'").get() as { n: number }).n,
    3,
  );
});

test("league: a week nobody looked at is still finalized later (catch-up)", async () => {
  const env = env0(at("2026-03-10T06:00:00Z")); // Tuesday of week 2026-03-09
  const u = await registerUser(env);
  give(env, u.id, 50);
  // Two weeks later, the first league view finalizes the skipped week too.
  env.clock.now = at("2026-03-24T06:00:00Z");
  const res = await request(env.app).get("/api/leagues/current").set(auth(u.token)).expect(200);
  assert.deepEqual(res.body.badges, [{ week: "2026-03-09", position: 1, coins: 50 }]);
  assert.ok(env.ctx.db.prepare("SELECT 1 FROM league_weeks WHERE week = '2026-03-09'").get());
});
