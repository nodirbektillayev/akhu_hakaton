// Small shared pieces of the live duel UI.
import { useEffect, useState } from "react";
import type { DuelPlayer } from "../../api/duel";
import { Avatar, RankBadge, cx } from "../ui";

/** performance.now(), re-rendered every `ms` while `active`. */
export function useNow(active: boolean, ms = 200): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!active) return;
    setNow(performance.now());
    const t = window.setInterval(() => setNow(performance.now()), ms);
    return () => window.clearInterval(t);
  }, [active, ms]);
  return now;
}

/** Whole seconds left until `until` (a performance.now() timestamp). */
export function secondsLeft(until: number | null, now: number): number {
  if (until === null) return 0;
  return Math.max(0, Math.ceil((until - now) / 1000));
}

/** 75 -> "1:15" */
export function clock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function PlayerCard({
  player,
  label,
  align = "start",
  size = "lg",
  muted,
}: {
  player: DuelPlayer;
  /** Visible name override, e.g. "Siz". */
  label?: string;
  align?: "start" | "end";
  size?: "md" | "lg";
  muted?: boolean;
}) {
  return (
    <div className={cx("duel-player", align === "end" && "duel-player--end", muted && "duel-player--muted")}>
      <Avatar name={player.displayName} id={player.id} size={size} />
      <div className="duel-player__who">
        <span className="duel-player__name">{label ?? player.displayName}</span>
        <RankBadge rank={player.rank} />
      </div>
    </div>
  );
}

/** "?" placeholder avatar while searching for an opponent. */
export function UnknownAvatar() {
  return (
    <span className="duel-unknown" aria-hidden>
      ?
    </span>
  );
}
