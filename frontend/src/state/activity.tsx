import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../api/client";
import type { HeartbeatResponse } from "../api/types";
import { useToast } from "../components/ui";
import { useAuth } from "./auth";

/**
 * Daily activity timer.
 * The SERVER measures time (heartbeat gaps); the client only decides *when* the
 * user is present: tab visible AND (some interaction in the last 2 minutes OR a
 * lesson video is playing). Between heartbeats the displayed timer ticks locally
 * for a smooth UI.
 *
 * Absence handling: when the user leaves (tab hidden or idle) a last normal beat
 * credits the time spent on the page so far, and the first beat after coming back is
 * sent with `{ resume: true }` so the server resets its baseline instead of crediting
 * the time spent away.
 */
const HEARTBEAT_MS = 30_000;
const IDLE_AFTER_MS = 2 * 60_000;
/** Do not retry a failed "resume" beat more often than this. */
const RESUME_RETRY_MS = 5_000;
/** Origins the YouTube IFrame API posts player events from. */
const YT_ORIGIN = /^https:\/\/(www\.)?youtube(-nocookie)?\.com$/;
const YT_PLAYING = 1;

interface ActivityState {
  todaySeconds: number;
  goalSeconds: number;
  goalReached: boolean;
  streak: { current: number; longest: number };
  /** True while the timer is counting (visible + recently active or watching a video). */
  active: boolean;
  /** Ask the server for fresh numbers (e.g. after earning coins elsewhere). */
  refresh: () => Promise<void>;
  /**
   * Count the user as present right now. Video players call this while a lesson is
   * playing: clicks inside a cross-origin iframe never reach this window.
   */
  markPresent: () => void;
}

const ActivityCtx = createContext<ActivityState | null>(null);

/** Reads the player state from a YouTube IFrame API postMessage, if it carries one. */
function youTubePlayerState(e: MessageEvent): number | undefined {
  if (!YT_ORIGIN.test(e.origin) || typeof e.data !== "string") return undefined;
  let msg: { event?: unknown; info?: unknown };
  try {
    msg = JSON.parse(e.data) as { event?: unknown; info?: unknown };
  } catch {
    return undefined;
  }
  if (msg.event === "onStateChange" && typeof msg.info === "number") return msg.info;
  if (msg.event === "infoDelivery" && msg.info && typeof msg.info === "object") {
    const state = (msg.info as { playerState?: unknown }).playerState;
    if (typeof state === "number") return state;
  }
  return undefined;
}

export function ActivityProvider({ children }: { children: ReactNode }) {
  const { user, patchUser } = useAuth();
  const toast = useToast();
  const [server, setServer] = useState<HeartbeatResponse | null>(null);
  const [localExtra, setLocalExtra] = useState(0);
  const [active, setActive] = useState(true);
  const lastInput = useRef(Date.now());
  const inFlight = useRef(false);
  /**
   * The next beat must not credit the gap since the previous one: the user was away
   * (tab hidden / idle) or this is the first beat of the page. Bumping `absentEpoch`
   * lets a resume beat that was already in flight avoid clearing a newer absence.
   */
  const wasAbsent = useRef(true);
  const absentEpoch = useRef(0);
  const lastResumeAttempt = useRef(0);
  /** Last player state reported by a YouTube iframe on this page. */
  const ytPlaying = useRef(false);

  const videoPlaying = () => ytPlaying.current && document.querySelector("iframe[src*=\"youtube\"]") !== null;
  const isPresent = () =>
    document.visibilityState === "visible" && (videoPlaying() || Date.now() - lastInput.current < IDLE_AFTER_MS);

  const apply = useCallback(
    (r: HeartbeatResponse) => {
      setServer(r);
      setLocalExtra(0);
      patchUser({ coins: r.coins, rank: r.rank });
      if (r.justReachedGoal) {
        toast({
          tone: "streak",
          title: `Kunlik maqsad bajarildi! 🔥 ${r.streak.current} kunlik streak`,
          body: `+${r.coinsAwarded} coin qo'shildi. Ertaga ham qaytib keling!`,
        });
      }
    },
    [patchUser, toast],
  );

  const beat = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    const resume = wasAbsent.current;
    const epoch = absentEpoch.current;
    if (resume) lastResumeAttempt.current = Date.now();
    try {
      const r = await api<HeartbeatResponse>("/activity/heartbeat", {
        method: "POST",
        body: resume ? { resume: true } : {},
      });
      if (resume && absentEpoch.current === epoch) wasAbsent.current = false;
      apply(r);
    } catch {
      /* offline: keep the last known numbers (and the resume flag) */
    } finally {
      inFlight.current = false;
    }
  }, [apply]);

  /** The user is leaving: credit the time spent so far, then mark the next beat as a resume. */
  const leave = useCallback(() => {
    absentEpoch.current += 1; // an in-flight resume beat must not clear this absence
    if (wasAbsent.current) return;
    wasAbsent.current = true;
    api<HeartbeatResponse>("/activity/heartbeat", { method: "POST", body: {}, keepalive: true }).then(apply, () => {
      /* offline / page closed */
    });
  }, [apply]);

  /** Presence signal (input, playing video). After an absence, re-baseline the server at once. */
  const markPresent = useCallback(() => {
    lastInput.current = Date.now();
    if (
      wasAbsent.current &&
      document.visibilityState === "visible" &&
      Date.now() - lastResumeAttempt.current > RESUME_RETRY_MS
    ) {
      void beat();
    }
  }, [beat]);

  // Track presence.
  useEffect(() => {
    const mark = () => markPresent();
    const events = ["pointerdown", "keydown", "scroll", "pointermove", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, mark, { passive: true }));
    const onVis = () => {
      if (document.visibilityState === "visible") mark();
      else leave();
    };
    // Lesson videos: the YouTube iframe reports its state via postMessage (clicks inside
    // it never reach this window); a <video> fires timeupdate (captured, it does not bubble).
    const onMessage = (e: MessageEvent) => {
      const state = youTubePlayerState(e);
      if (state === undefined) return;
      ytPlaying.current = state === YT_PLAYING;
      if (ytPlaying.current) mark();
    };
    const onTimeUpdate = (e: Event) => {
      if (e.target instanceof HTMLMediaElement && !e.target.paused) mark();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("message", onMessage);
    document.addEventListener("timeupdate", onTimeUpdate, true);
    return () => {
      events.forEach((e) => window.removeEventListener(e, mark));
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("message", onMessage);
      document.removeEventListener("timeupdate", onTimeUpdate, true);
    };
  }, [markPresent, leave]);

  // Heartbeat loop + local 1s ticker.
  useEffect(() => {
    if (!user) return;
    void beat();
    const hb = window.setInterval(() => {
      if (isPresent()) void beat();
    }, HEARTBEAT_MS);
    const tick = window.setInterval(() => {
      const present = isPresent();
      if (present && videoPlaying()) lastInput.current = Date.now();
      setActive(present);
      if (present) setLocalExtra((s) => Math.min(s + 1, 59));
      else if (document.visibilityState === "visible") leave(); // went idle
    }, 1000);
    return () => {
      window.clearInterval(hb);
      window.clearInterval(tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const value = useMemo<ActivityState>(() => {
    const goalSeconds = server?.goalSeconds ?? 900;
    return {
      todaySeconds: Math.min((server?.todaySeconds ?? 0) + localExtra, Math.max(goalSeconds, server?.todaySeconds ?? 0) + localExtra),
      goalSeconds,
      goalReached: server?.goalReached ?? false,
      streak: server?.streak ?? { current: 0, longest: 0 },
      active,
      refresh: beat,
      markPresent,
    };
  }, [server, localExtra, active, beat, markPresent]);

  return <ActivityCtx.Provider value={value}>{children}</ActivityCtx.Provider>;
}

export function useActivity(): ActivityState {
  const ctx = useContext(ActivityCtx);
  if (!ctx) throw new Error("useActivity outside ActivityProvider");
  return ctx;
}

/** 754 -> "12:34" */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}
