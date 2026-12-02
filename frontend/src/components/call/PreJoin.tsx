import { useEffect, useId, useRef } from "react";
import { Lock, Mic, MicOff, RefreshCw, Users, Video, VideoOff } from "lucide-react";
import type { LiveRoomInfo } from "../../api/calls";
import { Alert, Avatar, Badge, Button, cx } from "../ui";
import type { LocalMedia, MediaIssue } from "./useLocalMedia";

const MIC_ISSUE: Record<MediaIssue, string> = {
  denied: "Mikrofonga ruxsat berilmagan.",
  notfound: "Mikrofon topilmadi — faqat tinglash rejimida qo'shilasiz.",
  busy: "Mikrofon boshqa dastur tomonidan band.",
  insecure: "Kamera va mikrofon faqat xavfsiz (https) sahifada ishlaydi.",
  unsupported: "Brauzeringiz video qo'ng'iroqlarni qo'llamaydi. Chrome, Edge, Firefox yoki Safari'ning yangi versiyasidan foydalaning.",
  other: "Mikrofonni ochib bo'lmadi.",
};
const CAM_ISSUE: Record<MediaIssue, string> = {
  denied: "Kameraga ruxsat berilmagan.",
  notfound: "Kamera topilmadi — faqat ovoz bilan qo'shilishingiz mumkin.",
  busy: "Kamera boshqa dastur (masalan, Zoom) tomonidan band.",
  insecure: MIC_ISSUE.insecure,
  unsupported: MIC_ISSUE.unsupported,
  other: "Kamerani ochib bo'lmadi — faqat ovoz bilan qo'shilishingiz mumkin.",
};

function deviceLabel(d: MediaDeviceInfo, i: number, kind: string) {
  return d.label || `${kind} ${i + 1}`;
}

/** Camera preview, device pickers and the "Qo'shilish" button. */
export function PreJoin({
  me,
  media,
  room,
  connected,
  connError,
  joining,
  joinError,
  onJoin,
}: {
  me: { id: number; displayName: string };
  media: LocalMedia;
  room: LiveRoomInfo | null;
  connected: boolean;
  connError: string | null;
  joining: boolean;
  joinError: string | null;
  onJoin: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const micSel = useId();
  const camSel = useId();
  const preview = media.camOn ? media.stream : null;

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.srcObject = preview;
    if (preview) el.play().catch(() => {});
  }, [preview]);

  const denied = media.micIssue === "denied" && media.camIssue === "denied";
  const blocking = media.micIssue === "insecure" || media.micIssue === "unsupported";
  const full = Boolean(room?.full);
  const names = room?.participants.map((p) => p.displayName) ?? [];

  return (
    <div className="live-prejoin">
      <div className="live-preview">
        <video
          ref={videoRef}
          className="live-preview__video live-tile__video--mirror"
          autoPlay
          playsInline
          muted
          hidden={!preview}
          aria-label="Kamerangiz ko'rinishi"
        />
        {!preview && (
          <div className="live-preview__off">
            <Avatar name={me.displayName} id={me.id} size="lg" />
            <span>{media.starting || media.camBusy ? "Kamera yoqilmoqda…" : "Kamera o'chiq"}</span>
          </div>
        )}
        <div className="live-preview__toggles">
          <Button
            variant={media.micOn && media.audioTrack ? "secondary" : "danger"}
            iconOnly
            icon={media.micOn && media.audioTrack ? <Mic size={18} aria-hidden /> : <MicOff size={18} aria-hidden />}
            aria-label={media.micOn ? "Mikrofonni o'chirish" : "Mikrofonni yoqish"}
            aria-pressed={media.micOn && Boolean(media.audioTrack)}
            loading={media.micBusy}
            disabled={blocking}
            onClick={() => media.setMicOn(!(media.micOn && media.audioTrack))}
          />
          <Button
            variant={media.camOn ? "secondary" : "danger"}
            iconOnly
            icon={media.camOn ? <Video size={18} aria-hidden /> : <VideoOff size={18} aria-hidden />}
            aria-label={media.camOn ? "Kamerani o'chirish" : "Kamerani yoqish"}
            aria-pressed={media.camOn}
            loading={media.camBusy}
            disabled={blocking}
            onClick={() => media.setCamOn(!media.camOn)}
          />
        </div>
      </div>

      <div className="live-prejoin__panel">
        <div className="live-prejoin__intro">
          <h2 className="live-prejoin__title">Jonli xona</h2>
          <p className="muted">Kursdoshlaringiz bilan kamera va mikrofon orqali birga o'qing, savollarni muhokama qiling.</p>
        </div>

        <div className="live-prejoin__who" aria-live="polite">
          <Badge tone={names.length ? "success" : "neutral"} icon={<Users size={14} aria-hidden />}>
            <span className="tabular">
              {room ? room.count : "–"}/{room?.maxParticipants ?? 6}
            </span>
          </Badge>
          <span className="muted">
            {!room
              ? "Xona holati yuklanmoqda…"
              : names.length === 0
                ? "Hozircha hech kim yo'q — birinchi bo'ling!"
                : `Hozir xonada: ${names.slice(0, 4).join(", ")}${names.length > 4 ? ` va yana ${names.length - 4} kishi` : ""}`}
          </span>
        </div>

        {denied ? (
          <Alert tone="warning">
            Kamera va mikrofonga ruxsat berilmagan. Manzil satridagi qulf belgisini bosing, ruxsat bering va{" "}
            <button type="button" className="live-link" onClick={media.restart}>
              qayta urinib ko'ring
            </button>
            . Ruxsatsiz ham qo'shilib, boshqalarni ko'rishingiz va eshitishingiz mumkin.
          </Alert>
        ) : (
          <>
            {media.micIssue && <Alert tone={blocking ? "danger" : "warning"}>{MIC_ISSUE[media.micIssue]}</Alert>}
            {media.camIssue && !blocking && <Alert tone="info">{CAM_ISSUE[media.camIssue]}</Alert>}
          </>
        )}

        {(media.mics.length > 0 || media.cams.length > 0) && (
          <div className="live-devices">
            {media.mics.length > 0 && (
              <div className="c-field">
                <label className="c-field__label" htmlFor={micSel}>
                  Mikrofon
                </label>
                <select
                  id={micSel}
                  className="c-input live-select"
                  value={media.micId}
                  onChange={(e) => media.selectMic(e.target.value)}
                >
                  {media.mics.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {deviceLabel(d, i, "Mikrofon")}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {media.cams.length > 0 && (
              <div className="c-field">
                <label className="c-field__label" htmlFor={camSel}>
                  Kamera
                </label>
                <select
                  id={camSel}
                  className="c-input live-select"
                  value={media.camId}
                  onChange={(e) => media.selectCam(e.target.value)}
                >
                  {media.cams.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {deviceLabel(d, i, "Kamera")}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        {joinError && <Alert tone="danger">{joinError}</Alert>}
        {!connected && connError && <Alert tone="warning">{connError}</Alert>}

        <Button
          size="lg"
          block
          onClick={onJoin}
          loading={joining || (!connected && !connError)}
          disabled={full || blocking || !connected}
          className={cx("live-join")}
        >
          {full ? "Xona to'la" : !connected ? "Ulanmoqda…" : "Qo'shilish"}
        </Button>

        <p className="live-note">
          <Lock size={14} aria-hidden />
          <span>
            Video va ovoz to'g'ridan-to'g'ri ishtirokchilar o'rtasida (peer-to-peer) uzatiladi va yozib olinmaydi. Xonada ko'pi
            bilan {room?.maxParticipants ?? 6} kishi bo'lishi mumkin.
          </span>
        </p>
        {media.micIssue === "busy" || media.camIssue === "busy" ? (
          <Button variant="ghost" size="sm" icon={<RefreshCw size={14} aria-hidden />} onClick={media.restart}>
            Qurilmalarni qayta tekshirish
          </Button>
        ) : null}
      </div>
    </div>
  );
}
