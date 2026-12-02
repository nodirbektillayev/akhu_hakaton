import { z } from "zod";
import type { AppContext } from "../../context.ts";

/** Mesh WebRTC: every participant uploads one stream per peer, so rooms stay small. */
export const MAX_CALL_PARTICIPANTS = 6;
/** Upper bound for one relayed signaling message (SDP offers are usually 3-8 KB). */
export const MAX_SIGNAL_BYTES = 16 * 1024;

export interface CallParticipant {
  socketId: string;
  userId: number;
  displayName: string;
  audio: boolean;
  video: boolean;
  screen: boolean;
}

/** In-memory live rooms of one AppContext (one server process). */
export interface CallRegistry {
  /** courseId -> socketId -> participant (insertion order = join order). */
  rooms: Map<number, Map<string, CallParticipant>>;
  /** socketId -> courseId of the one room that socket is in. */
  roomOf: Map<string, number>;
}

const registries = new WeakMap<AppContext, CallRegistry>();

/** Shared by the socket handlers and the REST routes of the same ctx. */
export function callRegistry(ctx: AppContext): CallRegistry {
  let reg = registries.get(ctx);
  if (!reg) {
    reg = { rooms: new Map(), roomOf: new Map() };
    registries.set(ctx, reg);
  }
  return reg;
}

export function roomParticipants(reg: CallRegistry, courseId: number): CallParticipant[] {
  return [...(reg.rooms.get(courseId)?.values() ?? [])];
}

/** Live participant count per course (only rooms with someone in them). */
export function liveCounts(reg: CallRegistry): Record<number, number> {
  const counts: Record<number, number> = {};
  for (const [courseId, members] of reg.rooms) if (members.size > 0) counts[courseId] = members.size;
  return counts;
}

/** Remove a socket from its room. Returns the removed participant and its course, or null. */
export function removeFromRoom(
  reg: CallRegistry,
  socketId: string,
): { courseId: number; participant: CallParticipant } | null {
  const courseId = reg.roomOf.get(socketId);
  if (courseId === undefined) return null;
  reg.roomOf.delete(socketId);
  const members = reg.rooms.get(courseId);
  const participant = members?.get(socketId);
  members?.delete(socketId);
  if (members && members.size === 0) reg.rooms.delete(courseId);
  return participant ? { courseId, participant } : null;
}

/* ------------------------------------------------------------------ ICE */

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

const iceUrl = z.string().trim().min(1).max(512).regex(/^(stun|stuns|turn|turns):/i);
const iceServersSchema = z
  .array(
    z.object({
      urls: z.union([iceUrl, z.array(iceUrl).min(1).max(10)]),
      username: z.string().max(256).optional(),
      credential: z.string().max(512).optional(),
    }),
  )
  .max(10);

export const DEFAULT_ICE_SERVERS: IceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];

let warnedBadIce = false;

/**
 * ICE servers for clients, read from the environment on each call:
 * ICE_SERVERS = JSON array of RTCIceServer (default: Google's public STUN), plus an
 * optional TURN server from TURN_URL / TURN_USERNAME / TURN_CREDENTIAL.
 */
export function iceServers(env: NodeJS.ProcessEnv = process.env): IceServer[] {
  let servers: IceServer[] = DEFAULT_ICE_SERVERS;
  const raw = env.ICE_SERVERS?.trim();
  if (raw) {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
    const result = iceServersSchema.safeParse(parsed);
    if (result.success) servers = result.data;
    else if (!warnedBadIce) {
      warnedBadIce = true;
      console.warn("[calls] ICE_SERVERS is not a valid JSON array of ICE servers; using the default STUN server");
    }
  }
  const turnUrl = env.TURN_URL?.trim();
  const urls = (turnUrl ?? "")
    .split(",")
    .map((u) => u.trim())
    .filter((u) => iceUrl.safeParse(u).success);
  if (urls.length > 0) {
    servers = [
      ...servers,
      {
        urls: urls.length === 1 ? urls[0]! : urls,
        ...(env.TURN_USERNAME ? { username: env.TURN_USERNAME } : {}),
        ...(env.TURN_CREDENTIAL ? { credential: env.TURN_CREDENTIAL } : {}),
      },
    ];
  }
  return servers.map((s) => ({ ...s }));
}
