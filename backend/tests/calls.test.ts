import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { Server } from "socket.io";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import { attachCommunitySocket } from "../src/modules/community/socket.ts";
import { MAX_CALL_PARTICIPANTS, MAX_SIGNAL_BYTES, iceServers } from "../src/modules/calls/state.ts";
import type { LearningEvent } from "../src/context.ts";
import { advance, auth, makeTestEnv, registerUser, type TestEnv } from "./helpers.ts";

// ---------------------------------------------------------------- helpers

function enrollDirect(env: TestEnv, userId: number, courseId: number) {
  env.ctx.db
    .prepare("INSERT OR IGNORE INTO enrollments (user_id, course_id, enrolled_at) VALUES (?, ?, ?)")
    .run(userId, courseId, env.ctx.now().toISOString());
}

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

function connect(s: SocketEnv, token: string): Promise<ClientSocket> {
  const client = ioClient(s.url, { auth: { token }, transports: ["websocket"], reconnection: false, forceNew: true });
  s.clients.push(client);
  return new Promise((resolve, reject) => {
    client.once("connect", () => resolve(client));
    client.once("connect_error", (err) => reject(err));
  });
}

type AckResponse = { ok: boolean; error?: { code: string; message: string }; [k: string]: unknown };
type Participant = { socketId: string; userId: number; displayName: string; audio: boolean; video: boolean; screen: boolean };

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

/** n users enrolled in course 1, each with a connected socket. */
async function setup(n: number) {
  const env = makeTestEnv();
  const s = await startSocketServer(env);
  const users = [];
  for (let i = 0; i < n; i++) {
    const u = await registerUser(env);
    enrollDirect(env, u.id, 1);
    users.push({ ...u, socket: await connect(s, u.token) });
  }
  return { env, s, users };
}

const offer = { description: { type: "offer", sdp: "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n" } };

// ---------------------------------------------------------------- tests

test("calls: join/leave with participant events, ack carries others + ICE servers", async (t) => {
  const { env, s, users } = await setup(3);
  t.after(s.close);
  const [a, b, c] = users as [(typeof users)[0], (typeof users)[0], (typeof users)[0]];
  const events: LearningEvent[] = [];
  env.ctx.bus.on("learning:event", (e: LearningEvent) => events.push(e));

  const joinA = await emitAck(a.socket, "call:join", { courseId: 1, audio: true, video: true });
  assert.equal(joinA.ok, true, JSON.stringify(joinA));
  assert.equal(joinA.courseId, 1);
  assert.equal(joinA.selfId, a.socket.id);
  assert.deepEqual(joinA.participants, []);
  assert.equal(joinA.maxParticipants, MAX_CALL_PARTICIPANTS);
  assert.deepEqual(joinA.iceServers, [{ urls: "stun:stun.l.google.com:19302" }]);
  assert.deepEqual(events, [{ kind: "live_room_joined", userId: a.id, courseId: 1 }]);

  const aSeesB = waitFor<Participant>(a.socket, "call:participant-joined");
  const joinB = await emitAck(b.socket, "call:join", { courseId: 1 });
  assert.equal(joinB.ok, true);
  assert.deepEqual(joinB.participants, [
    { socketId: a.socket.id, userId: a.id, displayName: a.username, audio: true, video: true, screen: false },
  ]);
  assert.deepEqual(await aSeesB, {
    socketId: b.socket.id,
    userId: b.id,
    displayName: b.username,
    audio: false,
    video: false,
    screen: false,
  });

  // Joining the same room again is idempotent (no duplicate event, no extra learning event).
  const dup = receivedWithin(a.socket, "call:participant-joined");
  assert.equal((await emitAck(b.socket, "call:join", { courseId: 1 })).ok, true);
  assert.equal(await dup, false);
  assert.equal(events.length, 2);

  // REST view + counts.
  const live = await request(env.app).get("/api/courses/1/live").set(auth(c.token));
  assert.equal(live.status, 200);
  assert.equal(live.body.count, 2);
  assert.deepEqual(
    live.body.participants.map((p: { displayName: string }) => p.displayName),
    [a.username, b.username],
  );
  assert.equal(live.body.maxParticipants, MAX_CALL_PARTICIPANTS);
  assert.ok(Array.isArray(live.body.iceServers));
  const counts = await request(env.app).get("/api/live/counts").set(auth(c.token));
  assert.deepEqual(counts.body.counts, { "1": 2 });

  // Leave: the others are told; the leaver is not.
  const aSeesLeft = waitFor<{ socketId: string; userId: number }>(a.socket, "call:participant-left");
  const bSelf = receivedWithin(b.socket, "call:participant-left");
  const left = await emitAck(b.socket, "call:leave");
  assert.deepEqual(left, { ok: true, left: 1 });
  assert.deepEqual(await aSeesLeft, { socketId: b.socket.id, userId: b.id });
  assert.equal(await bSelf, false);
  assert.deepEqual((await emitAck(b.socket, "call:leave")), { ok: true, left: null });

  assert.equal((await request(env.app).get("/api/courses/1/live").set(auth(c.token))).body.count, 1);
  await emitAck(a.socket, "call:leave");
  assert.deepEqual((await request(env.app).get("/api/live/counts").set(auth(c.token))).body.counts, {});
});

test("calls: unenrolled users are rejected (socket and REST), unknown course 404", async (t) => {
  const { env, s, users } = await setup(1);
  t.after(s.close);
  const outsider = await registerUser(env);
  const os = await connect(s, outsider.token);

  const denied = await emitAck(os, "call:join", { courseId: 1 });
  assert.equal(denied.ok, false);
  assert.equal(denied.error?.code, "FORBIDDEN");
  assert.equal((await emitAck(os, "call:join", { courseId: 9999 })).error?.code, "NOT_FOUND");

  assert.equal((await request(env.app).get("/api/courses/1/live")).status, 401);
  assert.equal((await request(env.app).get("/api/courses/1/live").set(auth(outsider.token))).status, 403);
  assert.equal((await request(env.app).get("/api/courses/9999/live").set(auth(outsider.token))).status, 404);
  assert.equal((await request(env.app).get("/api/courses/abc/live").set(auth(outsider.token))).status, 400);
  assert.equal((await request(env.app).get("/api/live/counts")).status, 401);

  // Without joining, the outsider can neither signal nor publish state.
  assert.equal((await emitAck(os, "call:signal", { to: users[0]!.socket.id, data: offer })).error?.code, "FORBIDDEN");
  assert.equal((await emitAck(os, "call:state", { audio: true, video: true, screen: false })).error?.code, "FORBIDDEN");
});

test("calls: room is capped at MAX_CALL_PARTICIPANTS -> ROOM_FULL", async (t) => {
  const { env, s, users } = await setup(MAX_CALL_PARTICIPANTS + 1);
  t.after(s.close);
  for (let i = 0; i < MAX_CALL_PARTICIPANTS; i++) {
    assert.equal((await emitAck(users[i]!.socket, "call:join", { courseId: 1 })).ok, true);
  }
  const last = users[MAX_CALL_PARTICIPANTS]!;
  const full = await emitAck(last.socket, "call:join", { courseId: 1 });
  assert.equal(full.ok, false);
  assert.equal(full.error?.code, "ROOM_FULL");
  const live = await request(env.app).get("/api/courses/1/live").set(auth(last.token));
  assert.equal(live.body.count, MAX_CALL_PARTICIPANTS);
  assert.equal(live.body.full, true);

  // A seat frees up when someone leaves.
  await emitAck(users[0]!.socket, "call:leave");
  assert.equal((await emitAck(last.socket, "call:join", { courseId: 1 })).ok, true);
});

test("calls: the same user joining from another socket replaces the old seat", async (t) => {
  const { s, users } = await setup(2);
  t.after(s.close);
  const [a, b] = users as [(typeof users)[0], (typeof users)[0]];
  await emitAck(a.socket, "call:join", { courseId: 1 });
  await emitAck(b.socket, "call:join", { courseId: 1 });
  const a2 = await connect(s, a.token);
  const ended = waitFor<{ reason: string }>(a.socket, "call:ended");
  const bSeesLeft = waitFor<{ socketId: string }>(b.socket, "call:participant-left");
  const join2 = await emitAck(a2, "call:join", { courseId: 1 });
  assert.equal(join2.ok, true);
  assert.deepEqual(await ended, { reason: "joined_elsewhere" });
  assert.equal((await bSeesLeft).socketId, a.socket.id);
  assert.deepEqual((join2.participants as Participant[]).map((p) => p.socketId), [b.socket.id]);
});

test("calls: signals are relayed only within the same room", async (t) => {
  const { env, s, users } = await setup(3);
  t.after(s.close);
  const [a, b, c] = users as [(typeof users)[0], (typeof users)[0], (typeof users)[0]];
  enrollDirect(env, c.id, 2);
  await emitAck(a.socket, "call:join", { courseId: 1 });
  await emitAck(b.socket, "call:join", { courseId: 1 });
  await emitAck(c.socket, "call:join", { courseId: 2 }); // another course's room

  // a -> b: delivered with the sender's socket id.
  const bGot = waitFor<{ from: string; data: unknown }>(b.socket, "call:signal");
  const cNothing = receivedWithin(c.socket, "call:signal");
  assert.equal((await emitAck(a.socket, "call:signal", { to: b.socket.id, data: offer })).ok, true);
  assert.deepEqual(await bGot, { from: a.socket.id, data: offer });
  assert.equal(await cNothing, false);

  const cand = { candidate: { candidate: "candidate:1 1 udp 2122260223 10.0.0.1 5000 typ host", sdpMid: "0", sdpMLineIndex: 0 } };
  const aGot = waitFor<{ from: string; data: unknown }>(a.socket, "call:signal");
  assert.equal((await emitAck(b.socket, "call:signal", { to: a.socket.id, data: cand })).ok, true);
  assert.deepEqual(await aGot, { from: b.socket.id, data: cand });
  // End-of-candidates marker.
  assert.equal((await emitAck(b.socket, "call:signal", { to: a.socket.id, data: { candidate: null } })).ok, true);

  // Cross-room, self, and unknown targets are refused and never delivered.
  const cNever = receivedWithin(c.socket, "call:signal", 300);
  assert.equal((await emitAck(a.socket, "call:signal", { to: c.socket.id, data: offer })).error?.code, "NOT_FOUND");
  assert.equal((await emitAck(c.socket, "call:signal", { to: a.socket.id, data: offer })).error?.code, "NOT_FOUND");
  assert.equal((await emitAck(a.socket, "call:signal", { to: a.socket.id, data: offer })).error?.code, "NOT_FOUND");
  assert.equal((await emitAck(a.socket, "call:signal", { to: "nope", data: offer })).error?.code, "NOT_FOUND");
  assert.equal(await cNever, false);

  // Moving to another room leaves the first one: signals to the old room stop working.
  const bSeesLeft = waitFor<{ socketId: string }>(b.socket, "call:participant-left");
  enrollDirect(env, a.id, 2);
  assert.equal((await emitAck(a.socket, "call:join", { courseId: 2 })).ok, true);
  assert.equal((await bSeesLeft).socketId, a.socket.id);
  assert.equal((await emitAck(a.socket, "call:signal", { to: b.socket.id, data: offer })).error?.code, "NOT_FOUND");
  assert.equal((await emitAck(a.socket, "call:signal", { to: c.socket.id, data: offer })).ok, true);
});

test("calls: state is broadcast to the room and reflected in later joins", async (t) => {
  const { env, s, users } = await setup(3);
  t.after(s.close);
  const [a, b, c] = users as [(typeof users)[0], (typeof users)[0], (typeof users)[0]];
  await emitAck(a.socket, "call:join", { courseId: 1 });
  await emitAck(b.socket, "call:join", { courseId: 1 });

  const bGot = waitFor<Participant>(b.socket, "call:state");
  const res = await emitAck(a.socket, "call:state", { audio: true, video: false, screen: true });
  assert.equal(res.ok, true);
  assert.deepEqual(await bGot, {
    socketId: a.socket.id,
    userId: a.id,
    displayName: a.username,
    audio: true,
    video: false,
    screen: true,
  });
  const joinC = await emitAck(c.socket, "call:join", { courseId: 1 });
  const seenA = (joinC.participants as Participant[]).find((p) => p.socketId === a.socket.id);
  assert.deepEqual([seenA?.audio, seenA?.video, seenA?.screen], [true, false, true]);

  // Unenrolled mid-call: the next state update drops the socket from the room.
  env.ctx.db.prepare("DELETE FROM enrollments WHERE user_id = ?").run(b.id);
  const ended = waitFor<{ reason: string }>(b.socket, "call:ended");
  const aSeesLeft = waitFor<{ socketId: string }>(a.socket, "call:participant-left");
  assert.equal((await emitAck(b.socket, "call:state", { audio: false, video: false, screen: false })).error?.code, "FORBIDDEN");
  assert.deepEqual(await ended, { reason: "unenrolled" });
  assert.equal((await aSeesLeft).socketId, b.socket.id);
});

test("calls: unenrolling via the API removes the seat at once; no more signals", async (t) => {
  const { env, s, users } = await setup(3);
  t.after(s.close);
  const [a, b, c] = users as [(typeof users)[0], (typeof users)[0], (typeof users)[0]];
  await emitAck(a.socket, "call:join", { courseId: 1 });
  await emitAck(b.socket, "call:join", { courseId: 1 });
  const ended = waitFor<{ reason: string }>(a.socket, "call:ended");
  const bSeesLeft = waitFor<{ socketId: string }>(b.socket, "call:participant-left");
  await request(env.app).delete("/api/courses/1/enroll").set(auth(a.token)).expect(204);
  assert.deepEqual(await ended, { reason: "unenrolled" });
  assert.equal((await bSeesLeft).socketId, a.socket.id);
  // a can no longer reach b, and newcomers / REST no longer list a.
  const sig = await emitAck(a.socket, "call:signal", { to: b.socket.id, data: { candidate: "candidate:1 1 udp 1 0.0.0.0 9 typ host" } });
  assert.equal(sig.ok, false);
  const joinC = await emitAck(c.socket, "call:join", { courseId: 1 });
  assert.deepEqual((joinC.participants as Participant[]).map((p) => p.socketId), [b.socket.id]);
  assert.equal((await request(env.app).get("/api/courses/1/live").set(auth(c.token))).body.count, 2);
});

test("calls: disconnect removes the participant and notifies the room", async (t) => {
  const { env, s, users } = await setup(2);
  t.after(s.close);
  const [a, b] = users as [(typeof users)[0], (typeof users)[0]];
  await emitAck(a.socket, "call:join", { courseId: 1 });
  await emitAck(b.socket, "call:join", { courseId: 1 });
  const aSeesLeft = waitFor<{ socketId: string; userId: number }>(a.socket, "call:participant-left");
  const bId = b.socket.id;
  b.socket.disconnect();
  assert.deepEqual(await aSeesLeft, { socketId: bId, userId: b.id });
  const live = await request(env.app).get("/api/courses/1/live").set(auth(a.token));
  assert.equal(live.body.count, 1);
  assert.equal((await emitAck(a.socket, "call:signal", { to: bId, data: offer })).error?.code, "NOT_FOUND");
});

test("calls: payloads are validated and handlers never crash", async (t) => {
  const { s, users } = await setup(2);
  t.after(s.close);
  const [a, b] = users as [(typeof users)[0], (typeof users)[0]];
  for (const bad of [undefined, null, "x", 1, [1], { courseId: "1" }, { courseId: -1 }, { courseId: 1.5 }, { courseId: 1, audio: "yes" }]) {
    const res = await emitAck(a.socket, "call:join", bad);
    assert.equal(res.ok, false, JSON.stringify(bad));
    assert.equal(res.error?.code, "BAD_REQUEST");
  }
  await emitAck(a.socket, "call:join", { courseId: 1 });
  await emitAck(b.socket, "call:join", { courseId: 1 });

  const badSignals = [
    undefined,
    { to: b.socket.id },
    { to: b.socket.id, data: {} },
    { to: b.socket.id, data: { description: { type: "hack", sdp: "x" } } },
    { to: b.socket.id, data: { description: { type: "offer", sdp: 5 } } },
    { to: b.socket.id, data: { description: { type: "offer", sdp: "x" }, extra: true } },
    { to: b.socket.id, data: { candidate: { candidate: "x", evil: 1 } } },
    { to: 42, data: offer },
  ];
  const bNothing = receivedWithin(b.socket, "call:signal", 300);
  for (const bad of badSignals) {
    const res = await emitAck(a.socket, "call:signal", bad);
    assert.equal(res.ok, false, JSON.stringify(bad));
    assert.equal(res.error?.code, "BAD_REQUEST", JSON.stringify(bad));
  }
  const huge = await emitAck(a.socket, "call:signal", {
    to: b.socket.id,
    data: { description: { type: "offer", sdp: "a".repeat(MAX_SIGNAL_BYTES + 10) } },
  });
  assert.equal(huge.error?.code, "PAYLOAD_TOO_LARGE");
  assert.equal(await bNothing, false);

  for (const bad of [undefined, {}, { audio: true }, { audio: 1, video: true, screen: false }]) {
    assert.equal((await emitAck(a.socket, "call:state", bad)).error?.code, "BAD_REQUEST");
  }
  // Events without an ack don't crash anything.
  a.socket.emit("call:join", "garbage");
  a.socket.emit("call:signal");
  a.socket.emit("call:state", null);
  a.socket.emit("call:leave", 1, 2, 3);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(a.socket.connected, true);
});

test("calls: signal rate limit is per socket", async (t) => {
  const { env, s, users } = await setup(2);
  t.after(s.close);
  env.ctx.config.rateLimitEnabled = true;
  const [a, b] = users as [(typeof users)[0], (typeof users)[0]];
  await emitAck(a.socket, "call:join", { courseId: 1 });
  await emitAck(b.socket, "call:join", { courseId: 1 });
  const data = { candidate: { candidate: "candidate:1 1 udp 1 10.0.0.1 5000 typ host", sdpMid: "0", sdpMLineIndex: 0 } };
  const results = await Promise.all(
    Array.from({ length: 205 }, () => emitAck(a.socket, "call:signal", { to: b.socket.id, data })),
  );
  assert.equal(results.filter((r) => r.ok).length, 200);
  assert.equal(results.find((r) => !r.ok)?.error?.code, "RATE_LIMITED");
  // b has its own budget; a's window slides with the clock.
  assert.equal((await emitAck(b.socket, "call:signal", { to: a.socket.id, data })).ok, true);
  advance(env, 11);
  assert.equal((await emitAck(a.socket, "call:signal", { to: b.socket.id, data })).ok, true);
});

test("calls: expired token -> auth:expired and the room is left", async (t) => {
  const { env, s, users } = await setup(2);
  t.after(s.close);
  const [a, b] = users as [(typeof users)[0], (typeof users)[0]];
  await emitAck(a.socket, "call:join", { courseId: 1 });
  await emitAck(b.socket, "call:join", { courseId: 1 });
  const { exp } = JSON.parse(Buffer.from(a.token.split(".")[1]!, "base64url").toString()) as { exp: number };
  env.clock.now = new Date(exp * 1000 + 1000);
  const expired = waitFor(a.socket, "auth:expired");
  const aId = a.socket.id;
  const bSeesLeft = waitFor<{ socketId: string }>(b.socket, "call:participant-left");
  const bNoSignal = receivedWithin(b.socket, "call:signal", 300);
  a.socket.emit("call:signal", { to: b.socket.id, data: offer });
  await expired;
  assert.equal((await bSeesLeft).socketId, aId);
  assert.equal(await bNoSignal, false);
});

test("calls: ICE servers come from ICE_SERVERS and TURN_* env vars", () => {
  assert.deepEqual(iceServers({}), [{ urls: "stun:stun.l.google.com:19302" }]);
  assert.deepEqual(iceServers({ ICE_SERVERS: '[{"urls":["stun:a.example:3478","stun:b.example"]}]' }), [
    { urls: ["stun:a.example:3478", "stun:b.example"] },
  ]);
  // Invalid JSON / invalid entries fall back to the default.
  assert.deepEqual(iceServers({ ICE_SERVERS: "nope" }), [{ urls: "stun:stun.l.google.com:19302" }]);
  assert.deepEqual(iceServers({ ICE_SERVERS: '[{"urls":"http://x"}]' }), [{ urls: "stun:stun.l.google.com:19302" }]);
  assert.deepEqual(
    iceServers({ TURN_URL: "turn:turn.example:3478", TURN_USERNAME: "u", TURN_CREDENTIAL: "p" }),
    [{ urls: "stun:stun.l.google.com:19302" }, { urls: "turn:turn.example:3478", username: "u", credential: "p" }],
  );
  assert.deepEqual(iceServers({ ICE_SERVERS: "[]", TURN_URL: "turn:a:3478,turns:a:5349" }), [
    { urls: ["turn:a:3478", "turns:a:5349"] },
  ]);
});
