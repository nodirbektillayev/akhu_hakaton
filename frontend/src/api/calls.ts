import { useEffect, useState } from "react";
import { api } from "./client";

/* Live rooms ("Jonli xona"): REST + Socket.IO contract (backend: src/modules/calls). */

export interface CallParticipant {
  socketId: string;
  userId: number;
  displayName: string;
  audio: boolean;
  video: boolean;
  screen: boolean;
}

export interface CallMediaState {
  audio: boolean;
  video: boolean;
  screen: boolean;
}

/** GET /api/courses/:courseId/live (enrolled learners only). */
export interface LiveRoomInfo {
  courseId: number;
  count: number;
  participants: Array<Omit<CallParticipant, "socketId">>;
  maxParticipants: number;
  full: boolean;
  iceServers: RTCIceServer[];
}

/** Ack of call:join: `participants` are the OTHER people already in the room. */
export interface CallJoinAck {
  courseId: number;
  selfId: string;
  participants: CallParticipant[];
  maxParticipants: number;
  iceServers: RTCIceServer[];
}

/** Relayed WebRTC signaling payload (perfect negotiation). */
export type CallSignalData =
  | { description: { type: RTCSdpType; sdp?: string } }
  | { candidate: RTCIceCandidateInit | null };

export type CallEndedReason = "joined_elsewhere" | "unenrolled";

/** Live participant counts of every course with an active room. */
export function getLiveCounts(signal?: AbortSignal) {
  return api<{ counts: Record<string, number>; maxParticipants: number }>("/live/counts", { signal });
}

const COUNT_POLL_MS = 20_000;
/** Window event the live room page fires when it knows the exact count (keeps the tab badge in sync). */
const COUNT_EVENT = "bilim:live-count";

export function announceLiveCount(courseId: number, count: number) {
  window.dispatchEvent(new CustomEvent(COUNT_EVENT, { detail: { courseId, count } }));
}

/** Number of people in the course's live room (null until known). Polls while the tab is visible. */
export function useLiveCount(courseId: number | null): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    if (courseId === null) return;
    let ctrl: AbortController | null = null;
    const load = () => {
      if (document.visibilityState === "hidden") return;
      ctrl?.abort();
      ctrl = new AbortController();
      getLiveCounts(ctrl.signal)
        .then((r) => setCount(r.counts[String(courseId)] ?? 0))
        .catch(() => {
          /* best effort: the badge just stays as it was */
        });
    };
    const onAnnounce = (e: Event) => {
      const d = (e as CustomEvent<{ courseId: number; count: number }>).detail;
      if (d?.courseId === courseId) setCount(d.count);
    };
    load();
    const id = window.setInterval(load, COUNT_POLL_MS);
    document.addEventListener("visibilitychange", load);
    window.addEventListener(COUNT_EVENT, onAnnounce);
    return () => {
      ctrl?.abort();
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", load);
      window.removeEventListener(COUNT_EVENT, onAnnounce);
    };
  }, [courseId]);
  return count;
}
