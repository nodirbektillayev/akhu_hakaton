// Lesson video players: YouTube IFrame Player API (privacy host) + <video> fallback.
// Both report how many seconds were actually played (seeking forward does not count)
// and fire onEnded when playback reaches the end.
import { useEffect, useRef, useState } from "react";
import { AlertCircle } from "lucide-react";

/* ---------------- Minimal IFrame API typings ---------------- */
interface YTPlayer {
  destroy(): void;
  getCurrentTime(): number;
  getDuration(): number;
}
interface YTPlayerEvent {
  target: YTPlayer;
  data: number;
}
interface YTNamespace {
  Player: new (
    el: HTMLElement,
    opts: {
      host?: string;
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (e: YTPlayerEvent) => void;
        onStateChange?: (e: YTPlayerEvent) => void;
        onError?: (e: YTPlayerEvent) => void;
      };
    },
  ) => YTPlayer;
}
declare global {
  interface Window {
    YT?: YTNamespace & { loaded?: number };
    onYouTubeIframeAPIReady?: () => void;
  }
}

const YT_ENDED = 0;
const YT_PLAYING = 1;

let ytPromise: Promise<YTNamespace> | null = null;

/** Loads https://www.youtube.com/iframe_api exactly once. */
function loadYouTubeApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytPromise) return ytPromise;
  ytPromise = new Promise<YTNamespace>((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      if (window.YT) resolve(window.YT);
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    script.onerror = () => {
      ytPromise = null;
      script.remove();
      reject(new Error("YouTube API yuklanmadi"));
    };
    document.head.appendChild(script);
  });
  return ytPromise;
}

export interface VideoProgress {
  /** Seconds actually played (forward seeks are not counted). */
  watchedSeconds: number;
  /** Player-reported duration (0 until known). */
  durationSec: number;
}

interface PlayerProps {
  title: string;
  onEnded?: () => void;
  onProgress?: (p: VideoProgress) => void;
}

/** Accumulates played time from position deltas; jumps > 2.5s are treated as seeks. */
function makeTracker() {
  let last: number | null = null;
  let watched = 0;
  return {
    sample(position: number) {
      if (last !== null) {
        const d = position - last;
        if (d > 0 && d <= 2.5) watched += d;
      }
      last = position;
      return watched;
    },
    reset() {
      last = null;
    },
  };
}

export function YouTubePlayer({ videoId, title, onEnded, onProgress }: PlayerProps & { videoId: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const cbs = useRef({ onEnded, onProgress });
  cbs.current = { onEnded, onProgress };
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    setFailed(false);
    let disposed = false;
    let player: YTPlayer | null = null;
    let timer: number | undefined;
    const tracker = makeTracker();

    const report = () => {
      if (!player) return;
      try {
        const watched = tracker.sample(player.getCurrentTime());
        cbs.current.onProgress?.({ watchedSeconds: watched, durationSec: player.getDuration() || 0 });
      } catch {
        /* player not ready */
      }
    };
    const stopTimer = () => {
      if (timer !== undefined) window.clearInterval(timer);
      timer = undefined;
    };

    // The API replaces the target node with an iframe, so give it a node React does not own.
    const target = document.createElement("div");
    host.appendChild(target);

    loadYouTubeApi()
      .then((YT) => {
        if (disposed) return;
        player = new YT.Player(target, {
          host: "https://www.youtube-nocookie.com",
          videoId,
          width: "100%",
          height: "100%",
          playerVars: { playsinline: 1, rel: 0, modestbranding: 1 },
          events: {
            onReady: (e) => {
              const iframe = host.querySelector("iframe");
              iframe?.setAttribute("title", title);
              try {
                cbs.current.onProgress?.({ watchedSeconds: 0, durationSec: e.target.getDuration() || 0 });
              } catch {
                /* ignore */
              }
            },
            onStateChange: (e) => {
              if (e.data === YT_PLAYING) {
                tracker.reset();
                tracker.sample(e.target.getCurrentTime());
                stopTimer();
                timer = window.setInterval(report, 1000);
              } else {
                report();
                stopTimer();
                if (e.data === YT_ENDED) cbs.current.onEnded?.();
              }
            },
            onError: () => setFailed(true),
          },
        });
      })
      .catch(() => {
        if (!disposed) setFailed(true);
      });

    return () => {
      disposed = true;
      stopTimer();
      try {
        player?.destroy();
      } catch {
        /* already gone */
      }
      host.replaceChildren();
    };
    // title only labels the iframe; do not rebuild the player for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId]);

  return (
    <div className="course-video">
      <div ref={hostRef} className="course-video__frame" />
      {failed && (
        <div className="course-video__error" role="alert">
          <AlertCircle size={28} aria-hidden />
          <p>Videoni yuklab bo'lmadi.</p>
          <a href={`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`} target="_blank" rel="noreferrer">
            YouTube'da ochish
          </a>
        </div>
      )}
    </div>
  );
}

export function FileVideoPlayer({ src, title, onEnded, onProgress }: PlayerProps & { src: string }) {
  const tracker = useRef(makeTracker());
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    tracker.current = makeTracker();
    setFailed(false);
  }, [src]);

  return (
    <div className="course-video">
      <video
        className="course-video__frame"
        src={src}
        controls
        playsInline
        preload="metadata"
        aria-label={title}
        onPlay={(e) => {
          tracker.current.reset();
          tracker.current.sample(e.currentTarget.currentTime);
        }}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          const watched = tracker.current.sample(v.currentTime);
          onProgress?.({ watchedSeconds: watched, durationSec: Number.isFinite(v.duration) ? v.duration : 0 });
        }}
        onEnded={() => onEnded?.()}
        onError={() => setFailed(true)}
      />
      {failed && (
        <div className="course-video__error" role="alert">
          <AlertCircle size={28} aria-hidden />
          <p>Videoni yuklab bo'lmadi.</p>
        </div>
      )}
    </div>
  );
}

/** Picks the YouTube player when a videoId is known, otherwise a plain <video>. */
export function LessonVideo({
  videoId,
  videoUrl,
  ...rest
}: PlayerProps & { videoId: string | null; videoUrl: string }) {
  return videoId ? <YouTubePlayer videoId={videoId} {...rest} /> : <FileVideoPlayer src={videoUrl} {...rest} />;
}
