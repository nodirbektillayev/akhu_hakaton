import { useEffect, useRef, useState } from "react";

const POLL_MS = 150;
/** RMS (0..1) above which someone counts as speaking. */
const SPEAKING_LEVEL = 0.035;
/** Keep the highlight a little after they stop, so it doesn't flicker between words. */
const HOLD_MS = 900;

interface Meter {
  stream: MediaStream;
  trackId: string;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  buffer: Uint8Array<ArrayBuffer>;
  lastLoud: number;
}

let sharedCtx: AudioContext | null = null;
function audioContext(): AudioContext | null {
  if (sharedCtx && sharedCtx.state !== "closed") return sharedCtx;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    sharedCtx = new Ctor();
  } catch {
    sharedCtx = null;
  }
  return sharedCtx;
}

/**
 * Which tile is speaking: measures every stream's audio with WebAudio and returns the
 * ids currently above the speaking threshold, plus the loudest one ("active speaker").
 * `streams` maps tile id -> stream (streams without audio are ignored).
 */
export function useActiveSpeaker(streams: Map<string, MediaStream | null>, enabled: boolean) {
  const [state, setState] = useState<{ active: string | null; speaking: ReadonlySet<string> }>({
    active: null,
    speaking: new Set(),
  });
  const meters = useRef(new Map<string, Meter>());

  // Attach/detach analysers as streams come and go.
  useEffect(() => {
    if (!enabled) return;
    const ctx = audioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    const current = meters.current;
    for (const [id, meter] of current) {
      const stream = streams.get(id);
      const track = stream?.getAudioTracks()[0];
      if (stream !== meter.stream || !track || track.id !== meter.trackId) {
        meter.source.disconnect();
        current.delete(id);
      }
    }
    for (const [id, stream] of streams) {
      const track = stream?.getAudioTracks()[0];
      if (!stream || !track || current.has(id)) continue;
      try {
        const source = ctx.createMediaStreamSource(new MediaStream([track]));
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.3;
        source.connect(analyser); // not connected to the destination: measuring only
        current.set(id, {
          stream,
          trackId: track.id,
          source,
          analyser,
          buffer: new Uint8Array(new ArrayBuffer(analyser.fftSize)),
          lastLoud: 0,
        });
      } catch {
        /* stream without a usable audio track */
      }
    }
  }, [streams, enabled]);

  useEffect(() => {
    if (!enabled) return;
    let prevKey = "";
    const id = window.setInterval(() => {
      const now = performance.now();
      let best: string | null = null;
      let bestLevel = 0;
      const speaking = new Set<string>();
      for (const [tileId, m] of meters.current) {
        const track = m.stream.getAudioTracks()[0];
        if (!track || !track.enabled || track.readyState !== "live") continue;
        m.analyser.getByteTimeDomainData(m.buffer);
        let sum = 0;
        for (const v of m.buffer) {
          const x = (v - 128) / 128;
          sum += x * x;
        }
        const rms = Math.sqrt(sum / m.buffer.length);
        if (rms > SPEAKING_LEVEL) m.lastLoud = now;
        if (now - m.lastLoud < HOLD_MS) {
          speaking.add(tileId);
          if (rms > bestLevel) {
            bestLevel = rms;
            best = tileId;
          }
        }
      }
      setState((prev) => {
        const active = best ?? (prev.active && speaking.has(prev.active) ? prev.active : null);
        const key = `${active}|${[...speaking].sort().join(",")}`;
        if (key === prevKey) return prev;
        prevKey = key;
        return { active, speaking };
      });
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [enabled]);

  // Unmount: drop every analyser.
  useEffect(
    () => () => {
      for (const m of meters.current.values()) m.source.disconnect();
      meters.current.clear();
    },
    [],
  );

  return state;
}
