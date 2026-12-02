import { useCallback, useEffect, useMemo, useRef, useState } from "react";

/** Why a device could not be opened. */
export type MediaIssue = "denied" | "notfound" | "busy" | "insecure" | "unsupported" | "other";

export interface LocalMedia {
  /** Mic + camera tracks, for the self preview and the speaking meter. */
  stream: MediaStream | null;
  audioTrack: MediaStreamTrack | null;
  cameraTrack: MediaStreamTrack | null;
  screenTrack: MediaStreamTrack | null;
  /** What actually goes out on the video sender: screen wins over camera. */
  outgoingVideo: MediaStreamTrack | null;
  micOn: boolean;
  camOn: boolean;
  /** Initial device request still running. */
  starting: boolean;
  micBusy: boolean;
  camBusy: boolean;
  micIssue: MediaIssue | null;
  camIssue: MediaIssue | null;
  mics: MediaDeviceInfo[];
  cams: MediaDeviceInfo[];
  micId: string;
  camId: string;
  canShareScreen: boolean;
  setMicOn: (on: boolean) => void;
  setCamOn: (on: boolean) => void;
  selectMic: (deviceId: string) => void;
  selectCam: (deviceId: string) => void;
  startScreen: () => Promise<MediaIssue | null>;
  stopScreen: () => void;
  /** Stop every track (camera light off). */
  stopAll: () => void;
  /** Request mic/camera again (after stopAll, or after the user fixed permissions). */
  restart: () => void;
}

const VIDEO_CONSTRAINTS: MediaTrackConstraints = {
  width: { ideal: 640 },
  height: { ideal: 360 },
  frameRate: { ideal: 24, max: 30 },
};
const AUDIO_CONSTRAINTS: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

export function mediaIssue(err: unknown): MediaIssue {
  const name = err instanceof DOMException || err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") return "notfound";
  if (name === "NotReadableError" || name === "AbortError" || name === "TrackStartError") return "busy";
  return "other";
}

function mediaSupport(): MediaIssue | null {
  if (typeof navigator === "undefined") return "unsupported";
  if (!navigator.mediaDevices?.getUserMedia) return window.isSecureContext ? "unsupported" : "insecure";
  if (typeof RTCPeerConnection === "undefined") return "unsupported";
  return null;
}

const stopTrack = (t: MediaStreamTrack | null) => {
  try {
    t?.stop();
  } catch {
    /* already stopped */
  }
};

/** Camera, microphone and screen tracks for the live room. Everything is stopped on unmount. */
export function useLocalMedia(): LocalMedia {
  const support = useMemo(mediaSupport, []);
  const [audioTrack, setAudioTrack] = useState<MediaStreamTrack | null>(null);
  const [cameraTrack, setCameraTrack] = useState<MediaStreamTrack | null>(null);
  const [screenTrack, setScreenTrack] = useState<MediaStreamTrack | null>(null);
  const [micOn, setMicOnState] = useState(true);
  const [camOn, setCamOnState] = useState(true);
  const [starting, setStarting] = useState(support === null);
  const [micBusy, setMicBusy] = useState(false);
  const [camBusy, setCamBusy] = useState(false);
  const [micIssue, setMicIssue] = useState<MediaIssue | null>(support);
  const [camIssue, setCamIssue] = useState<MediaIssue | null>(support);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [micId, setMicId] = useState("");
  const [camId, setCamId] = useState("");
  const [nonce, setNonce] = useState(0);

  // Latest values for async callbacks and unmount cleanup.
  const live = useRef({ audio: null as MediaStreamTrack | null, camera: null as MediaStreamTrack | null, screen: null as MediaStreamTrack | null });
  const seq = useRef({ audio: 0, video: 0 });
  const mounted = useRef(true);
  const micOnRef = useRef(micOn);
  micOnRef.current = micOn;

  const putAudio = useCallback((t: MediaStreamTrack | null) => {
    if (live.current.audio !== t) stopTrack(live.current.audio);
    live.current.audio = t;
    if (t) t.enabled = micOnRef.current;
    setAudioTrack(t);
  }, []);
  const putCamera = useCallback((t: MediaStreamTrack | null) => {
    if (live.current.camera !== t) stopTrack(live.current.camera);
    live.current.camera = t;
    setCameraTrack(t);
  }, []);

  const refreshDevices = useCallback(async () => {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      if (mounted.current) setDevices(list);
    } catch {
      /* ignore */
    }
  }, []);

  const openAudio = useCallback(
    async (deviceId: string) => {
      const my = ++seq.current.audio;
      setMicBusy(true);
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: deviceId ? { ...AUDIO_CONSTRAINTS, deviceId: { exact: deviceId } } : AUDIO_CONSTRAINTS,
        });
        const t = s.getAudioTracks()[0] ?? null;
        if (!mounted.current || my !== seq.current.audio) return void stopTrack(t);
        putAudio(t);
        setMicIssue(null);
        void refreshDevices();
      } catch (err) {
        if (mounted.current && my === seq.current.audio) setMicIssue(mediaIssue(err));
      } finally {
        if (mounted.current && my === seq.current.audio) setMicBusy(false);
      }
    },
    [putAudio, refreshDevices],
  );

  const openCamera = useCallback(
    async (deviceId: string) => {
      const my = ++seq.current.video;
      setCamBusy(true);
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          video: deviceId ? { ...VIDEO_CONSTRAINTS, deviceId: { exact: deviceId } } : VIDEO_CONSTRAINTS,
        });
        const t = s.getVideoTracks()[0] ?? null;
        if (!mounted.current || my !== seq.current.video) return void stopTrack(t);
        putCamera(t);
        setCamIssue(null);
        void refreshDevices();
      } catch (err) {
        if (mounted.current && my === seq.current.video) {
          setCamIssue(mediaIssue(err));
          setCamOnState(false);
        }
      } finally {
        if (mounted.current && my === seq.current.video) setCamBusy(false);
      }
    },
    [putCamera, refreshDevices],
  );

  // Initial request: one prompt for both; fall back to each device on its own
  // (e.g. no camera, or the camera is busy in another app).
  useEffect(() => {
    mounted.current = true;
    if (support !== null) return;
    let cancelled = false;
    const a = ++seq.current.audio;
    const v = ++seq.current.video;
    setStarting(true);
    (async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS, video: VIDEO_CONSTRAINTS });
        if (cancelled || a !== seq.current.audio || v !== seq.current.video) {
          s.getTracks().forEach(stopTrack);
          return;
        }
        putAudio(s.getAudioTracks()[0] ?? null);
        putCamera(s.getVideoTracks()[0] ?? null);
        setMicIssue(null);
        setCamIssue(null);
        setCamOnState(true);
      } catch (err) {
        if (cancelled) return;
        const issue = mediaIssue(err);
        if (issue === "denied") {
          setMicIssue("denied");
          setCamIssue("denied");
          setCamOnState(false);
        } else {
          // Try each device separately so a missing camera still allows an audio-only join.
          await Promise.all([openAudio(""), openCamera("")]);
        }
      } finally {
        if (!cancelled) {
          setStarting(false);
          void refreshDevices();
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [support, nonce, putAudio, putCamera, openAudio, openCamera, refreshDevices]);

  // Device list changes (headset plugged in, camera unplugged).
  useEffect(() => {
    if (support !== null) return;
    const md = navigator.mediaDevices;
    const on = () => void refreshDevices();
    md.addEventListener?.("devicechange", on);
    return () => md.removeEventListener?.("devicechange", on);
  }, [support, refreshDevices]);

  // Unmount / route change: release every device.
  useEffect(
    () => () => {
      mounted.current = false;
      seq.current.audio++;
      seq.current.video++;
      stopTrack(live.current.audio);
      stopTrack(live.current.camera);
      stopTrack(live.current.screen);
      live.current = { audio: null, camera: null, screen: null };
    },
    [],
  );

  // Keep the selected ids in sync with the tracks actually in use.
  useEffect(() => {
    const id = audioTrack?.getSettings().deviceId;
    if (id) setMicId(id);
  }, [audioTrack]);
  useEffect(() => {
    const id = cameraTrack?.getSettings().deviceId;
    if (id) setCamId(id);
  }, [cameraTrack]);

  // A device unplugged mid-call ends its track.
  useEffect(() => {
    if (!cameraTrack) return;
    const onEnded = () => {
      if (live.current.camera === cameraTrack) {
        putCamera(null);
        setCamOnState(false);
      }
    };
    cameraTrack.addEventListener("ended", onEnded);
    return () => cameraTrack.removeEventListener("ended", onEnded);
  }, [cameraTrack, putCamera]);
  useEffect(() => {
    if (!audioTrack) return;
    const onEnded = () => {
      if (live.current.audio === audioTrack) putAudio(null);
    };
    audioTrack.addEventListener("ended", onEnded);
    return () => audioTrack.removeEventListener("ended", onEnded);
  }, [audioTrack, putAudio]);

  const setMicOn = useCallback(
    (on: boolean) => {
      setMicOnState(on);
      micOnRef.current = on;
      const t = live.current.audio;
      if (t) t.enabled = on;
      else if (on && support === null) void openAudio(micId);
    },
    [micId, openAudio, support],
  );

  const setCamOn = useCallback(
    (on: boolean) => {
      setCamOnState(on);
      if (!on) {
        seq.current.video++;
        setCamBusy(false);
        putCamera(null); // stop the camera so its light goes off
      } else if (!live.current.camera && support === null) {
        void openCamera(camId);
      }
    },
    [camId, openCamera, putCamera, support],
  );

  const selectMic = useCallback(
    (deviceId: string) => {
      setMicId(deviceId);
      void openAudio(deviceId);
    },
    [openAudio],
  );
  const selectCam = useCallback(
    (deviceId: string) => {
      setCamId(deviceId);
      setCamOnState(true);
      void openCamera(deviceId);
    },
    [openCamera],
  );

  const canShareScreen =
    support === null &&
    typeof navigator.mediaDevices?.getDisplayMedia === "function" &&
    !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

  const stopScreen = useCallback(() => {
    stopTrack(live.current.screen);
    live.current.screen = null;
    setScreenTrack(null);
  }, []);

  const startScreen = useCallback(async (): Promise<MediaIssue | null> => {
    if (!canShareScreen) return "unsupported";
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
      const t = s.getVideoTracks()[0] ?? null;
      if (!mounted.current || !t) {
        s.getTracks().forEach(stopTrack);
        return "other";
      }
      try {
        t.contentHint = "detail";
      } catch {
        /* optional */
      }
      stopTrack(live.current.screen);
      live.current.screen = t;
      // "Stop sharing" in the browser's own UI.
      t.addEventListener("ended", () => {
        if (live.current.screen === t) {
          live.current.screen = null;
          setScreenTrack(null);
        }
      });
      setScreenTrack(t);
      return null;
    } catch (err) {
      return mediaIssue(err);
    }
  }, [canShareScreen]);

  const stopAll = useCallback(() => {
    seq.current.audio++;
    seq.current.video++;
    putAudio(null);
    putCamera(null);
    stopScreen();
  }, [putAudio, putCamera, stopScreen]);

  const restart = useCallback(() => {
    setMicIssue(support);
    setCamIssue(support);
    setCamOnState(true);
    setNonce((n) => n + 1);
  }, [support]);

  const stream = useMemo(() => {
    const tracks = [audioTrack, cameraTrack].filter((t): t is MediaStreamTrack => t !== null);
    return tracks.length ? new MediaStream(tracks) : null;
  }, [audioTrack, cameraTrack]);

  const mics = useMemo(() => devices.filter((d) => d.kind === "audioinput" && d.deviceId), [devices]);
  const cams = useMemo(() => devices.filter((d) => d.kind === "videoinput" && d.deviceId), [devices]);

  return {
    stream,
    audioTrack,
    cameraTrack,
    screenTrack,
    outgoingVideo: screenTrack ?? (camOn ? cameraTrack : null),
    micOn,
    camOn: camOn && cameraTrack !== null,
    starting,
    micBusy,
    camBusy,
    micIssue,
    camIssue,
    mics,
    cams,
    micId,
    camId,
    canShareScreen,
    setMicOn,
    setCamOn,
    selectMic,
    selectCam,
    startScreen,
    stopScreen,
    stopAll,
    restart,
  };
}
