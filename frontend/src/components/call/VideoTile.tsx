import { useEffect, useRef } from "react";
import { Loader2, MicOff, MonitorUp, VideoOff, WifiOff } from "lucide-react";
import { Avatar, cx } from "../ui";

export type TileConnection = "self" | RTCPeerConnectionState;

const CONNECTION_TEXT: Partial<Record<TileConnection, string>> = {
  new: "Ulanmoqda…",
  connecting: "Ulanmoqda…",
  disconnected: "Aloqa uzildi, qayta ulanmoqda…",
  failed: "Ulanib bo'lmadi, qayta urinilmoqda…",
};

/** One participant: video (or avatar when the camera is off), name, mic/camera/screen indicators. */
export function VideoTile({
  id,
  userId,
  name,
  stream,
  audio,
  video,
  screen,
  local,
  connection,
  speaking,
  active,
}: {
  id: string;
  userId: number;
  name: string;
  stream: MediaStream | null;
  audio: boolean;
  video: boolean;
  screen: boolean;
  local: boolean;
  connection: TileConnection;
  speaking: boolean;
  active: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const hasVideoTrack = Boolean(stream?.getVideoTracks().some((t) => t.readyState === "live"));
  const showVideo = (video || screen) && hasVideoTrack;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    if (stream) {
      // Autoplay is allowed: the user clicked "Qo'shilish" first.
      el.play().catch(() => {
        /* retried on the next stream change */
      });
    }
  }, [stream]);

  const pending = connection !== "self" && connection !== "connected" ? CONNECTION_TEXT[connection] : undefined;
  const state = [audio ? null : "mikrofon o'chiq", video || screen ? null : "kamera o'chiq", screen ? "ekran ulashmoqda" : null, speaking ? "gapirmoqda" : null]
    .filter(Boolean)
    .join(", ");

  return (
    <figure
      className={cx("live-tile", active && "live-tile--active", speaking && "live-tile--speaking", local && "live-tile--local")}
      data-peer={id}
      data-connection={connection}
      data-video={showVideo ? "on" : "off"}
      aria-label={`${name}${state ? `: ${state}` : ""}`}
    >
      {/* The element always exists so remote audio keeps playing while the camera is off. */}
      <video
        ref={ref}
        className={cx("live-tile__video", local && !screen && "live-tile__video--mirror", screen && "live-tile__video--contain")}
        autoPlay
        playsInline
        muted={local}
        hidden={!showVideo}
      />
      {!showVideo && (
        <div className="live-tile__placeholder" aria-hidden>
          <Avatar name={name} id={userId} size="lg" />
        </div>
      )}
      {pending && (
        <div className="live-tile__status" role="status">
          {connection === "failed" || connection === "disconnected" ? (
            <WifiOff size={16} aria-hidden />
          ) : (
            <Loader2 size={16} className="live-spin" aria-hidden />
          )}
          <span>{pending}</span>
        </div>
      )}
      <figcaption className="live-tile__name">
        {!audio && <MicOff size={14} aria-label="Mikrofon o'chiq" />}
        {!video && !screen && <VideoOff size={14} aria-label="Kamera o'chiq" />}
        {screen && <MonitorUp size={14} aria-label="Ekran ulashilmoqda" />}
        <span className="live-tile__label">{name}</span>
      </figcaption>
    </figure>
  );
}
