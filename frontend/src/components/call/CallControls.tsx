import { Mic, MicOff, MonitorOff, MonitorUp, PhoneOff, Video, VideoOff } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "../ui";

function ControlButton({
  label,
  pressed,
  off,
  danger,
  disabled,
  busy,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  off?: boolean;
  danger?: boolean;
  disabled?: boolean;
  busy?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={cx("live-ctl", off && "live-ctl--off", danger && "live-ctl--leave", pressed && !off && !danger && "live-ctl--on")}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      aria-busy={busy || undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {busy ? <span className="c-spinner" aria-hidden /> : children}
      <span className="live-ctl__text" aria-hidden>
        {label}
      </span>
    </button>
  );
}

/** Bottom bar in the call: mic, camera, screen share, leave. */
export function CallControls({
  micOn,
  micAvailable,
  micBusy,
  camOn,
  camBusy,
  screenOn,
  canShareScreen,
  onMic,
  onCam,
  onScreen,
  onLeave,
}: {
  micOn: boolean;
  micAvailable: boolean;
  micBusy: boolean;
  camOn: boolean;
  camBusy: boolean;
  screenOn: boolean;
  canShareScreen: boolean;
  onMic: () => void;
  onCam: () => void;
  onScreen: () => void;
  onLeave: () => void;
}) {
  const micLive = micOn && micAvailable;
  return (
    <div className="live-controls" role="toolbar" aria-label="Qo'ng'iroq boshqaruvi">
      <ControlButton label={micLive ? "Mikrofonni o'chirish" : "Mikrofonni yoqish"} pressed={micLive} off={!micLive} busy={micBusy} onClick={onMic}>
        {micLive ? <Mic size={20} aria-hidden /> : <MicOff size={20} aria-hidden />}
      </ControlButton>
      <ControlButton label={camOn ? "Kamerani o'chirish" : "Kamerani yoqish"} pressed={camOn} off={!camOn} busy={camBusy} onClick={onCam}>
        {camOn ? <Video size={20} aria-hidden /> : <VideoOff size={20} aria-hidden />}
      </ControlButton>
      {canShareScreen && (
        <ControlButton label={screenOn ? "Ulashishni to'xtatish" : "Ekranni ulashish"} pressed={screenOn} onClick={onScreen}>
          {screenOn ? <MonitorOff size={20} aria-hidden /> : <MonitorUp size={20} aria-hidden />}
        </ControlButton>
      )}
      <ControlButton label="Xonadan chiqish" danger onClick={onLeave}>
        <PhoneOff size={20} aria-hidden />
      </ControlButton>
    </div>
  );
}
