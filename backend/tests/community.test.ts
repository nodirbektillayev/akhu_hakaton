import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { Server } from "socket.io";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import { createApp } from "../src/app.ts";
import { MAX_SOCKETS_PER_USER, attachCommunitySocket } from "../src/modules/community/socket.ts";
import { advance, auth, makeTestEnv, registerUser, type TestEnv } from "./helpers.ts";

// ---------------------------------------------------------------- helpers

function enrollDirect(env: TestEnv, userId: number, courseId: number) {
  env.ctx.db
    .prepare("INSERT OR IGNORE INTO enrollments (user_id, course_id, enrolled_at) VALUES (?, ?, ?)")
    .run(userId, courseId, env.ctx.now().toISOString());
}

function channelsOf(env: TestEnv, courseId: number) {
  return env.ctx.db
    .prepare("SELECT id, name FROM channels WHERE course_id = ? ORDER BY position")
    .all(courseId) as Array<{ id: number; name: string }>;
}

/** Course 1 + an enrolled user + its two channel ids. */
async function setup() {
  const env = makeTestEnv();
  const courseId = 1;
  const [general, qa] = channelsOf(env, courseId);
  assert.ok(general && qa);
  const alice = await registerUser(env);
  enrollDirect(env, alice.id, courseId);
  return { env, courseId, general: general.id, qa: qa.id, alice };
}

const post = (env: TestEnv, token: string, channelId: number, body: unknown) =>
  request(env.app).post(`/api/channels/${channelId}/messages`).set(auth(token)).send(body as object);

// ---------------------------------------------------------------- REST

test("non-enrolled users get 403, unknown ids 404, no token 401", async () => {
  const { env, courseId, general, alice } = await setup();
  const bob = await registerUser(env);
  const msg = await post(env, alice.token, general, { body: "salom" });
  assert.equal(msg.status, 201);

  assert.equal((await request(env.app).get(`/api/courses/${courseId}/channels`)).status, 401);
  assert.equal((await request(env.app).get(`/api/courses/${courseId}/channels`).set(auth(bob.token))).status, 403);
  assert.equal(
    (await request(env.app).get(`/api/channels/${general}/messages`).set(auth(bob.token))).status,
    403,
  );
  assert.equal((await post(env, bob.token, general, { body: "hi" })).status, 403);

  assert.equal((await request(env.app).get(`/api/courses/999/channels`).set(auth(alice.token))).status, 404);
  assert.equal((await request(env.app).get(`/api/channels/999/messages`).set(auth(alice.token))).status, 404);
  assert.equal((await post(env, alice.token, 999, { body: "x" })).status, 404);
  assert.equal(
    (await request(env.app).patch(`/api/messages/999`).set(auth(alice.token)).send({ body: "x" })).status,
    404,
  );
  assert.equal((await request(env.app).delete(`/api/messages/999`).set(auth(alice.token))).status, 404);
  assert.equal((await request(env.app).get(`/api/channels/abc/messages`).set(auth(alice.token))).status, 400);

  // Enrolled in another course doesn't help.
  enrollDirect(env, bob.id, 2);
  assert.equal(
    (await request(env.app).get(`/api/channels/${general}/messages`).set(auth(bob.token))).status,
    403,
  );
  // Once enrolled, access works.
  enrollDirect(env, bob.id, courseId);
  const ok = await request(env.app).get(`/api/channels/${general}/messages`).set(auth(bob.token));
  assert.equal(ok.status, 200);
  assert.equal(ok.body.messages.length, 1);
});

test("message DTO shape and body validation", async () => {
  const { env, general, alice } = await setup();
  const res = await post(env, alice.token, general, { body: "  <b>Salom</b> hammaga  " });
  assert.equal(res.status, 201);
  const m = res.body;
  assert.equal(m.channelId, general);
  assert.equal(m.body, "<b>Salom</b> hammaga"); // trimmed, stored as plain text
  assert.equal(m.deleted, false);
  assert.deepEqual(m.author, { id: alice.id, username: alice.username, displayName: alice.username });
  assert.equal(m.replyTo, null);
  assert.equal(m.createdAt, env.ctx.now().toISOString());
  assert.equal(m.editedAt, null);

  assert.equal((await post(env, alice.token, general, { body: "   " })).status, 400);
  assert.equal((await post(env, alice.token, general, { body: "" })).status, 400);
  assert.equal((await post(env, alice.token, general, {})).status, 400);
  assert.equal((await post(env, alice.token, general, { body: 42 })).status, 400);
  assert.equal((await post(env, alice.token, general, { body: "a".repeat(2001) })).status, 400);
  assert.equal((await post(env, alice.token, general, { body: "a".repeat(2000) })).status, 201);
  assert.equal((await post(env, alice.token, general, { body: "x", replyToId: "abc" })).status, 400);
  // SQL-looking text is just text.
  const sql = await post(env, alice.token, general, { body: "'); DROP TABLE messages; --" });
  assert.equal(sql.status, 201);
  assert.equal(sql.body.body, "'); DROP TABLE messages; --");
});

test("pagination with before/limit/hasMore returns oldest first", async () => {
  const { env, general, alice } = await setup();
  const ids: number[] = [];
  for (let i = 1; i <= 7; i++) ids.push((await post(env, alice.token, general, { body: `m${i}` })).body.id);

  const get = (q: string) =>
    request(env.app).get(`/api/channels/${general}/messages${q}`).set(auth(alice.token));

  const all = await get("");
  assert.equal(all.status, 200);
  assert.deepEqual(all.body.messages.map((m: { body: string }) => m.body), ["m1", "m2", "m3", "m4", "m5", "m6", "m7"]);
  assert.equal(all.body.hasMore, false);

  const page1 = await get("?limit=3");
  assert.deepEqual(page1.body.messages.map((m: { body: string }) => m.body), ["m5", "m6", "m7"]);
  assert.equal(page1.body.hasMore, true);

  const page2 = await get(`?limit=3&before=${page1.body.messages[0].id}`);
  assert.deepEqual(page2.body.messages.map((m: { body: string }) => m.body), ["m2", "m3", "m4"]);
  assert.equal(page2.body.hasMore, true);

  const page3 = await get(`?limit=3&before=${page2.body.messages[0].id}`);
  assert.deepEqual(page3.body.messages.map((m: { body: string }) => m.body), ["m1"]);
  assert.equal(page3.body.hasMore, false);

  const exact = await get(`?limit=4&before=${ids[4]}`); // m1..m4: exactly 4, nothing more
  assert.equal(exact.body.messages.length, 4);
  assert.equal(exact.body.hasMore, false);

  assert.equal((await get("?limit=0")).status, 400);
  assert.equal((await get("?limit=101")).status, 400);
  assert.equal((await get("?limit=abc")).status, 400);
  assert.equal((await get("?before=-1")).status, 400);
  assert.equal((await get("?limit=100")).status, 200);
});

test("replies: same channel only, excerpt and author included", async () => {
  const { env, general, qa, alice } = await setup();
  const bob = await registerUser(env);
  enrollDirect(env, bob.id, 1);

  const long = "s".repeat(150);
  const original = (await post(env, alice.token, general, { body: long })).body;
  const reply = await post(env, bob.token, general, { body: "javob", replyToId: original.id });
  assert.equal(reply.status, 201);
  assert.equal(reply.body.replyTo.id, original.id);
  assert.equal(reply.body.replyTo.body, "s".repeat(100));
  assert.deepEqual(reply.body.replyTo.author, { id: alice.id, displayName: alice.username });

  // Reply target in another channel (or nonexistent) is rejected.
  assert.equal((await post(env, bob.token, qa, { body: "x", replyToId: original.id })).status, 400);
  assert.equal((await post(env, bob.token, general, { body: "x", replyToId: 99999 })).status, 400);

  // Reply target in another course's channel is rejected too.
  enrollDirect(env, bob.id, 2);
  const otherChannel = channelsOf(env, 2)[0]!.id;
  const foreign = (await post(env, bob.token, otherChannel, { body: "boshqa kurs" })).body;
  assert.equal((await post(env, bob.token, general, { body: "x", replyToId: foreign.id })).status, 400);

  // After the original is deleted the reply shows a null excerpt.
  assert.equal((await request(env.app).delete(`/api/messages/${original.id}`).set(auth(alice.token))).status, 204);
  const list = await request(env.app).get(`/api/channels/${general}/messages`).set(auth(bob.token));
  const replyInList = list.body.messages.find((m: { id: number }) => m.id === reply.body.id);
  assert.equal(replyInList.replyTo.id, original.id);
  assert.equal(replyInList.replyTo.body, null);
  assert.equal(replyInList.replyTo.deleted, true);
  // Can't reply to a deleted message.
  assert.equal((await post(env, bob.token, general, { body: "x", replyToId: original.id })).status, 400);
});

test("edit and delete: own messages only, deleted body hidden", async () => {
  const { env, general, alice } = await setup();
  const bob = await registerUser(env);
  enrollDirect(env, bob.id, 1);
  const events: Array<[string, unknown]> = [];
  for (const e of ["message:new", "message:updated", "message:deleted"]) {
    env.ctx.bus.on(e, (p) => events.push([e, p]));
  }

  const msg = (await post(env, alice.token, general, { body: "asl matn" })).body;

  const patch = (token: string, body: unknown) =>
    request(env.app).patch(`/api/messages/${msg.id}`).set(auth(token)).send(body as object);

  assert.equal((await patch(bob.token, { body: "buzilgan" })).status, 403);
  assert.equal((await patch(alice.token, { body: "  " })).status, 400);
  assert.equal((await patch(alice.token, { body: "a".repeat(2001) })).status, 400);

  env.clock.now = new Date(env.clock.now.getTime() + 60_000);
  const edited = await patch(alice.token, { body: "tahrirlangan" });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.body, "tahrirlangan");
  assert.equal(edited.body.editedAt, env.clock.now.toISOString());

  assert.equal((await request(env.app).delete(`/api/messages/${msg.id}`).set(auth(bob.token))).status, 403);
  assert.equal((await request(env.app).delete(`/api/messages/${msg.id}`).set(auth(alice.token))).status, 204);
  // Already deleted: can't edit or delete again.
  assert.equal((await patch(alice.token, { body: "qayta" })).status, 404);
  assert.equal((await request(env.app).delete(`/api/messages/${msg.id}`).set(auth(alice.token))).status, 404);

  const list = await request(env.app).get(`/api/channels/${general}/messages`).set(auth(bob.token));
  assert.equal(list.body.messages.length, 1);
  assert.equal(list.body.messages[0].deleted, true);
  assert.equal(list.body.messages[0].body, null);
  assert.ok(!JSON.stringify(list.body).includes("tahrirlangan"));

  assert.deepEqual(
    events.map(([e]) => e),
    ["message:new", "message:updated", "message:deleted"],
  );
  assert.deepEqual(events[2]![1], { channelId: general, messageId: msg.id });

  // Unenrolled author can no longer edit/delete.
  const msg2 = (await post(env, bob.token, general, { body: "bob" })).body;
  env.ctx.db.prepare("DELETE FROM enrollments WHERE user_id = ?").run(bob.id);
  assert.equal(
    (await request(env.app).delete(`/api/messages/${msg2.id}`).set(auth(bob.token))).status,
    403,
  );
});

test("channel list includes messageCount and lastMessage", async () => {
  const { env, courseId, general, qa, alice } = await setup();
  const empty = await request(env.app).get(`/api/courses/${courseId}/channels`).set(auth(alice.token));
  assert.equal(empty.status, 200);
  assert.deepEqual(
    empty.body.channels.map((c: { name: string }) => c.name),
    ["Umumiy", "Savol-javob"],
  );
  for (const c of empty.body.channels) {
    assert.equal(c.messageCount, 0);
    assert.equal(c.lastMessage, null);
    assert.equal(typeof c.description, "string");
    assert.equal(typeof c.position, "number");
  }

  await post(env, alice.token, general, { body: "birinchi" });
  const second = (await post(env, alice.token, general, { body: "x".repeat(150) })).body;
  const third = (await post(env, alice.token, general, { body: "uchinchi" })).body;
  await request(env.app).delete(`/api/messages/${third.id}`).set(auth(alice.token));

  const res = await request(env.app).get(`/api/courses/${courseId}/channels`).set(auth(alice.token));
  const g = res.body.channels.find((c: { id: number }) => c.id === general);
  const q = res.body.channels.find((c: { id: number }) => c.id === qa);
  assert.equal(g.messageCount, 2); // deleted message not counted
  assert.equal(g.lastMessage.id, second.id);
  assert.equal(g.lastMessage.body, "x".repeat(100));
  assert.equal(g.lastMessage.createdAt, second.createdAt);
  assert.deepEqual(g.lastMessage.author, { id: alice.id, displayName: alice.username });
  assert.equal(q.messageCount, 0);
  assert.equal(q.lastMessage, null);
});

test("message creation is rate limited per user when enabled", async () => {
  const { env, general, alice } = await setup();
  env.ctx.config.rateLimitEnabled = true;
  const app = createApp(env.ctx); // fresh limiter store
  const bob = await registerUser(env);
  enrollDirect(env, bob.id, 1);
  let last = 0;
  for (let i = 0; i < 31; i++) {
    last = (await request(app).post(`/api/channels/${general}/messages`).set(auth(alice.token)).send({ body: `m${i}` }))
      .status;
  }
  assert.equal(last, 429);
  // Other users are unaffected.
  const other = await request(app).post(`/api/channels/${general}/messages`).set(auth(bob.token)).send({ body: "hi" });
  assert.equal(other.status, 201);
});

// ---------------------------------------------------------------- Socket.IO

interface SocketEnv {
  url: string;
  clients: ClientSocket[];
  close: () => Promise<void>;
}

async function startSocketServer(env: TestEnv): Promise<SocketEnv> {
  const httpServer: HttpServer = createServer(env.app);
  const io = new Server(httpServer);
  const detach = attachCommunitySocket(io, env.ctx);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = httpServer.address() as AddressInfo;
  const clients: ClientSocket[] = [];
  return {
    url: `http://127.0.0.1:${port}`,
    clients,
    close: async () => {
      for (const c of clients) c.disconnect();
      detach();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      httpServer.closeAllConnections();
    },
  };
}

function connect(s: SocketEnv, token: string | undefined): Promise<ClientSocket> {
  const client = ioClient(s.url, {
    auth: token === undefined ? {} : { token },
    transports: ["websocket"],
    reconnection: false,
    forceNew: true,
  });
  s.clients.push(client);
  return new Promise((resolve, reject) => {
    client.once("connect", () => resolve(client));
    client.once("connect_error", (err) => reject(err));
  });
}

type AckResponse = { ok: boolean; error?: { code: string; message: string }; [k: string]: unknown };

function emitAck(client: ClientSocket, event: string, payload?: unknown): Promise<AckResponse> {
  return client.timeout(2000).emitWithAck(event, payload) as Promise<AckResponse>;
}

function waitFor<T = unknown>(client: ClientSocket, event: string, ms = 2000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), ms);
    client.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

/** Resolves true if `event` arrives within ms, false otherwise. */
function receivedWithin(client: ClientSocket, event: string, ms = 200): Promise<boolean> {
  return new Promise((resolve) => {
    const handler = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      client.off(event, handler);
      resolve(false);
    }, ms);
    client.once(event, handler);
  });
}

test("socket: connection rejected without a valid token", async (t) => {
  const env = makeTestEnv();
  const s = await startSocketServer(env);
  t.after(s.close);
  await assert.rejects(connect(s, undefined), /unauthorized/);
  await assert.rejects(connect(s, "garbage"), /unauthorized/);
  const alice = await registerUser(env);
  const ok = await connect(s, alice.token);
  assert.equal(ok.connected, true);
});

test("socket: join denied when not enrolled, payloads validated, handlers never crash", async (t) => {
  const { env, general, alice } = await setup();
  const bob = await registerUser(env);
  const s = await startSocketServer(env);
  t.after(s.close);
  const bobSocket = await connect(s, bob.token);

  const denied = await emitAck(bobSocket, "channel:join", { channelId: general });
  assert.equal(denied.ok, false);
  assert.equal(denied.error?.code, "FORBIDDEN");

  const unknown = await emitAck(bobSocket, "channel:join", { channelId: 99999 });
  assert.equal(unknown.error?.code, "NOT_FOUND");

  for (const bad of [undefined, null, "x", { channelId: "1" }, { channelId: -1 }, [1, 2]]) {
    const res = await emitAck(bobSocket, "channel:join", bad);
    assert.equal(res.ok, false);
    assert.equal(res.error?.code, "BAD_REQUEST");
  }
  // Events without an ack callback don't crash anything.
  bobSocket.emit("channel:join", { channelId: general });
  bobSocket.emit("message:send", "garbage");
  bobSocket.emit("typing");

  const send = await emitAck(bobSocket, "message:send", { channelId: general, body: "kirmagan" });
  assert.equal(send.ok, false);
  assert.equal(send.error?.code, "FORBIDDEN");

  const typing = await emitAck(bobSocket, "typing", { channelId: general });
  assert.equal(typing.ok, false);

  // Enrolled user can join; still connected and functional after all of the above.
  const aliceSocket = await connect(s, alice.token);
  const joined = await emitAck(aliceSocket, "channel:join", { channelId: general });
  assert.deepEqual(joined, { ok: true, channelId: general });
  const tooLong = await emitAck(aliceSocket, "message:send", { channelId: general, body: "a".repeat(2001) });
  assert.equal(tooLong.ok, false);
  assert.equal(bobSocket.connected, true);
  const count = env.ctx.db.prepare("SELECT COUNT(*) AS n FROM messages").get() as { n: number };
  assert.equal(count.n, 0);
});

test("socket: room members receive message:new from socket send and REST POST", async (t) => {
  const { env, general, qa, alice } = await setup();
  const bob = await registerUser(env);
  enrollDirect(env, bob.id, 1);
  const s = await startSocketServer(env);
  t.after(s.close);

  const a = await connect(s, alice.token);
  const b = await connect(s, bob.token);
  assert.equal((await emitAck(a, "channel:join", { channelId: general })).ok, true);
  assert.equal((await emitAck(b, "channel:join", { channelId: general })).ok, true);

  // Socket send: both members (including sender) get the broadcast; sender gets the DTO in the ack.
  const aGot = waitFor<{ id: number; body: string }>(a, "message:new");
  const bGot = waitFor<{ id: number; body: string }>(b, "message:new");
  const ack = await emitAck(a, "message:send", { channelId: general, body: "  socketdan salom " });
  assert.equal(ack.ok, true);
  const sent = ack.message as { id: number; body: string; author: { id: number } };
  assert.equal(sent.body, "socketdan salom");
  assert.equal(sent.author.id, alice.id);
  assert.equal((await aGot).id, sent.id);
  assert.equal((await bGot).body, "socketdan salom");

  // Reply via socket, validated by the same service.
  const badReply = await emitAck(b, "message:send", { channelId: qa, body: "x", replyToId: sent.id });
  assert.equal(badReply.ok, false);
  const replyGot = waitFor<{ replyTo: { id: number } }>(a, "message:new");
  const replyAck = await emitAck(b, "message:send", { channelId: general, body: "javob", replyToId: sent.id });
  assert.equal(replyAck.ok, true);
  assert.equal((replyAck.message as { replyTo: { id: number } }).replyTo.id, sent.id);
  assert.equal((await replyGot).replyTo.id, sent.id);

  // REST POST is pushed to the room too.
  const restGot = waitFor<{ body: string; author: { id: number } }>(a, "message:new");
  const res = await post(env, bob.token, general, { body: "RESTdan" });
  assert.equal(res.status, 201);
  const pushed = await restGot;
  assert.equal(pushed.body, "RESTdan");
  assert.equal(pushed.author.id, bob.id);

  // Edits and deletes are pushed as well.
  const updated = waitFor<{ id: number; body: string; editedAt: string }>(b, "message:updated");
  await request(env.app).patch(`/api/messages/${sent.id}`).set(auth(alice.token)).send({ body: "yangi" });
  assert.equal((await updated).body, "yangi");
  const deleted = waitFor<{ channelId: number; messageId: number }>(b, "message:deleted");
  await request(env.app).delete(`/api/messages/${sent.id}`).set(auth(alice.token));
  assert.deepEqual(await deleted, { channelId: general, messageId: sent.id });

  // Messages in other channels aren't delivered; after leaving, nothing arrives.
  const otherChannel = receivedWithin(b, "message:new");
  await post(env, alice.token, qa, { body: "boshqa kanal" });
  assert.equal(await otherChannel, false);
  assert.equal((await emitAck(b, "channel:leave", { channelId: general })).ok, true);
  const afterLeave = receivedWithin(b, "message:new");
  await post(env, alice.token, general, { body: "ketgandan keyin" });
  assert.equal(await afterLeave, false);
});

test("socket: unenrolled members stop receiving messages", async (t) => {
  const { env, general, alice } = await setup();
  const bob = await registerUser(env);
  enrollDirect(env, bob.id, 1);
  const s = await startSocketServer(env);
  t.after(s.close);
  const b = await connect(s, bob.token);
  assert.equal((await emitAck(b, "channel:join", { channelId: general })).ok, true);
  env.ctx.db.prepare("DELETE FROM enrollments WHERE user_id = ?").run(bob.id);
  const got = receivedWithin(b, "message:new");
  await post(env, alice.token, general, { body: "maxfiy" });
  assert.equal(await got, false);
});

test("socket: typing goes to other room members but not the sender", async (t) => {
  const { env, general, qa, alice } = await setup();
  const bob = await registerUser(env);
  const carol = await registerUser(env);
  enrollDirect(env, bob.id, 1);
  enrollDirect(env, carol.id, 1);
  const s = await startSocketServer(env);
  t.after(s.close);

  const a = await connect(s, alice.token);
  const b = await connect(s, bob.token);
  const c = await connect(s, carol.token); // enrolled but in another channel's room
  await emitAck(a, "channel:join", { channelId: general });
  await emitAck(b, "channel:join", { channelId: general });
  await emitAck(c, "channel:join", { channelId: qa });

  const bGot = waitFor<{ channelId: number; user: { id: number; displayName: string } }>(b, "typing");
  const aSelf = receivedWithin(a, "typing");
  const cOther = receivedWithin(c, "typing");
  const ack = await emitAck(a, "typing", { channelId: general });
  assert.equal(ack.ok, true);
  assert.deepEqual(await bGot, { channelId: general, user: { id: alice.id, displayName: alice.username } });
  assert.equal(await aSelf, false);
  assert.equal(await cOther, false);

  // Typing in a room the socket hasn't joined is refused.
  const notJoined = await emitAck(a, "typing", { channelId: qa });
  assert.equal(notJoined.ok, false);
});

test("socket + REST: message:send limit is per USER, shared across sockets and REST", async (t) => {
  const { env, general, alice } = await setup();
  env.ctx.config.rateLimitEnabled = true;
  const bob = await registerUser(env);
  enrollDirect(env, bob.id, 1);
  const s = await startSocketServer(env);
  t.after(s.close);
  const sockets = await Promise.all([connect(s, alice.token), connect(s, alice.token), connect(s, alice.token)]);

  // 10 messages per 10 s per user, spread over 3 sockets and REST.
  for (let i = 0; i < 9; i++) {
    const res = await emitAck(sockets[i % 3]!, "message:send", { channelId: general, body: `m${i}` });
    assert.equal(res.ok, true, JSON.stringify(res));
  }
  assert.equal((await post(env, alice.token, general, { body: "rest 10" })).status, 201);

  const limited = await emitAck(sockets[2]!, "message:send", { channelId: general, body: "m11" });
  assert.equal(limited.ok, false);
  assert.equal(limited.error?.code, "RATE_LIMITED");
  const rest = await post(env, alice.token, general, { body: "rest 11" });
  assert.equal(rest.status, 429);
  assert.equal(rest.body.error.code, "RATE_LIMITED");

  // A new socket does not get a fresh budget.
  const extra = await connect(s, alice.token);
  assert.equal((await emitAck(extra, "message:send", { channelId: general, body: "x" })).ok, false);

  // Other users are unaffected; the window slides with the (injected) clock.
  assert.equal((await post(env, bob.token, general, { body: "bob" })).status, 201);
  advance(env, 10);
  assert.equal((await emitAck(sockets[0]!, "message:send", { channelId: general, body: "later" })).ok, true);
});

test("REST: PATCH and DELETE messages are rate limited per user", async () => {
  const { env, general, alice } = await setup();
  const bob = await registerUser(env);
  enrollDirect(env, bob.id, 1);
  const own = await post(env, alice.token, general, { body: "edit me" });
  const victim = await post(env, alice.token, general, { body: "delete me" });
  const bobs = await post(env, bob.token, general, { body: "bob" });
  env.ctx.config.rateLimitEnabled = true;

  for (let i = 0; i < 10; i++) {
    await request(env.app).patch(`/api/messages/${own.body.id}`).set(auth(alice.token)).send({ body: `e${i}` }).expect(200);
  }
  const edit = await request(env.app).patch(`/api/messages/${own.body.id}`).set(auth(alice.token)).send({ body: "e" });
  assert.equal(edit.status, 429);
  assert.equal(edit.body.error.code, "RATE_LIMITED");
  // edits and deletes share one budget
  const del = await request(env.app).delete(`/api/messages/${victim.body.id}`).set(auth(alice.token));
  assert.equal(del.status, 429);
  // other users unaffected
  await request(env.app).patch(`/api/messages/${bobs.body.id}`).set(auth(bob.token)).send({ body: "b2" }).expect(200);

  advance(env, 10);
  await request(env.app).delete(`/api/messages/${victim.body.id}`).set(auth(alice.token)).expect(204);
});

test("socket: typing limit is per user across sockets", async (t) => {
  const { env, general, alice } = await setup();
  env.ctx.config.rateLimitEnabled = true;
  const s = await startSocketServer(env);
  t.after(s.close);
  const a1 = await connect(s, alice.token);
  const a2 = await connect(s, alice.token);
  for (const c of [a1, a2]) assert.equal((await emitAck(c, "channel:join", { channelId: general })).ok, true);
  for (let i = 0; i < 5; i++) assert.equal((await emitAck(i % 2 ? a2 : a1, "typing", { channelId: general })).ok, true);
  const limited = await emitAck(a2, "typing", { channelId: general });
  assert.equal(limited.ok, false);
  assert.equal(limited.error?.code, "RATE_LIMITED");
});

test("socket: at most MAX_SOCKETS_PER_USER concurrent connections per user", async (t) => {
  const { env, alice } = await setup();
  const bob = await registerUser(env);
  const s = await startSocketServer(env);
  t.after(s.close);
  const conns = [];
  for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) conns.push(await connect(s, alice.token));
  await assert.rejects(connect(s, alice.token), /too_many_connections/);
  // other users are unaffected
  assert.equal((await connect(s, bob.token)).connected, true);

  // closing one frees a slot (once the server has seen the disconnect)
  conns[0]!.disconnect();
  let reconnected: ClientSocket | undefined;
  for (let i = 0; i < 50 && !reconnected; i++) {
    await new Promise((r) => setTimeout(r, 20));
    reconnected = await connect(s, alice.token).catch(() => undefined);
  }
  assert.equal(reconnected?.connected, true);
});

test("socket: expired token -> auth:expired and disconnect on the next event", async (t) => {
  const { env, general, alice } = await setup();
  const s = await startSocketServer(env);
  t.after(s.close);
  const a = await connect(s, alice.token);
  assert.equal((await emitAck(a, "channel:join", { channelId: general })).ok, true);

  const { exp } = JSON.parse(Buffer.from(alice.token.split(".")[1]!, "base64url").toString()) as { exp: number };
  env.clock.now = new Date(exp * 1000 + 1000);

  const expired = waitFor(a, "auth:expired");
  const disconnected = new Promise<string>((resolve) => a.once("disconnect", (reason) => resolve(reason)));
  a.emit("message:send", { channelId: general, body: "too late" });
  await expired;
  assert.equal(await disconnected, "io server disconnect");
  const n = env.ctx.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE body = 'too late'").get() as { n: number };
  assert.equal(n.n, 0, "event after expiry must not be processed");
});
