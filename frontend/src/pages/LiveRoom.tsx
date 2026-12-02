import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Lock, Radio, RefreshCw, SearchX, Video } from "lucide-react";
import { announceLiveCount, type CallEndedReason, type CallMediaState, type CallParticipant, type LiveRoomInfo } from "../api/calls";
import { createChatSocket, SOCKET_TOO_MANY, SOCKET_UNAUTHORIZED, type ChatSocket } from "../api/socket";
import type { CourseDetail } from "../api/types";
import { useApi } from "../api/useApi";
import { CourseHeader } from "../components/CourseHeader";
import { CallControls } from "../components/call/CallControls";
import { CallMesh, type PeerSnapshot } from "../components/call/mesh";
import { PreJoin } from "../components/call/PreJoin";
import { useActiveSpeaker } from "../components/call/useActiveSpeaker";
import { useLocalMedia } from "../components/call/useLocalMedia";
import { VideoTile } from "../components/call/VideoTile";
import { Alert, Badge, Button, EmptyState, Spinner, useToast } from "../components/ui";
import { useAuth, useUser } from "../state/auth";
import "./live.css";

/** Reconnect backoff after a handshake rejection (same policy as the community chat). */
const RETRY_BASE_MS = 2000;
const RETRY_MAX_MS = 30_000;
const ROOM_POLL_MS = 10_000;
const JOIN_TIMEOUT_MS = 10_000;

type Phase = "prejoin" | "joining" | "call" | "left";

export default function LiveRoomPage() {
  const params = useParams();
  const courseId = Number(params.courseId);
  // A different course is a different room: start from scratch.
  return <LiveRoom key={courseId} courseId={courseId} />;
}

function LiveRoom({ courseId }: { courseId: number }) {
  const valid = Number.isInteger(courseId) && courseId > 0;
  const course = useApi<CourseDetail>(valid ? `/courses/${courseId}` : null);
  const room = useApi<LiveRoomInfo>(valid ? `/courses/${courseId}/live` : null);
  const courseData = course.data && course.data.id === courseId ? course.data : null;
  // Only ask for camera/mic once we know the learner may use this room.
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    if (room.data) setAllowed(true);
  }, [room.data]);

  let body;
  if (!valid || room.error?.status === 404) {
    body = (
      <EmptyState icon={<SearchX size={28} />} title="Kurs topilmadi">
        <Link to="/courses">Kurslar ro'yxatiga qaytish</Link>
      </EmptyState>
    );
  } else if (room.error?.status === 403) {
    body = (
      <EmptyState
        icon={<Lock size={28} />}
        title="Jonli xona faqat kursga yozilganlar uchun"
        action={
          <Link to={`/courses/${courseId}`} className="c-btn c-btn--primary">
            Kursga o'tish
          </Link>
        }
      >
        Kursga yoziling va kursdoshlaringiz bilan jonli o'qing.
      </EmptyState>
    );
  } else if (allowed) {
    body = <LiveSession courseId={courseId} room={room.data} reloadRoom={room.reload} />;
  } else if (room.error) {
    body = (
      <Alert tone="danger">
        {room.error.message}{" "}
        <button type="button" className="live-link" onClick={room.reload}>
          Qayta urinish
        </button>
      </Alert>
    );
  } else {
    body = (
      <div className="live-loading">
        <Spinner label="Jonli xona yuklanmoqda" />
      </div>
    );
  }

  return (
    <div className="live-page">
      <CourseHeader course={courseData} />
      {body}
    </div>
  );
}

/* ------------------------------------------------------------------ session */

function LiveSession({
  courseId,
  room,
  reloadRoom,
}: {
  courseId: number;
  room: LiveRoomInfo | null;
  reloadRoom: () => void;
}) {
  const me = useUser();
  const { logout } = useAuth();
  const toast = useToast();
  const media = useLocalMedia();

  const [phase, setPhase] = useState<Phase>("prejoin");
  /** Socket dropped mid-call: keep showing the call while rejoining. */
  const [rejoining, setRejoining] = useState(false);
  const [participants, setParticipants] = useState<CallParticipant[]>([]);
  const [peers, setPeers] = useState<PeerSnapshot[]>([]);
  const [maxParticipants, setMaxParticipants] = useState(6);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [leftReason, setLeftReason] = useState<CallEndedReason | "left" | null>(null);

  const [socket, setSocket] = useState<ChatSocket | null>(null);
  const [connected, setConnected] = useState(false);
  const [sockError, setSockError] = useState<string | null>(null);

  const meshRef = useRef<CallMesh | null>(null);
  /** The user wants to be in the room (survives socket reconnects). */
  const wantJoin = useRef(false);
  const lastSent = useRef<CallMediaState | null>(null);
  const mediaRef = useRef(media);
  mediaRef.current = media;
  const reloadRef = useRef(reloadRoom);
  reloadRef.current = reloadRoom;

  const teardown = useCallback(() => {
    meshRef.current?.close();
    meshRef.current = null;
    lastSent.current = null;
    setPeers([]);
    setParticipants([]);
  }, []);

  const join = useCallback(() => {
    const s = socket;
    if (!s) return;
    wantJoin.current = true;
    setJoinError(null);
    setPhase((p) => (p === "call" ? p : "joining"));
    if (!s.connected) return; // the "connect" handler joins
    const m = mediaRef.current;
    const audio = m.micOn && m.audioTrack !== null;
    const video = m.camOn;
    s.timeout(JOIN_TIMEOUT_MS).emit("call:join", { courseId, audio, video }, (err, res) => {
      if (!wantJoin.current) {
        // Left (or unmounted) while the join was in flight.
        if (!err && res.ok) s.emit("call:leave");
        return;
      }
      setRejoining(false);
      const failure = err
        ? "Server javob bermadi. Qayta urinib ko'ring."
        : !res.ok
          ? res.error.code === "ROOM_FULL"
            ? "Xona to'la. Birozdan keyin qayta urinib ko'ring."
            : res.error.message
          : null;
      if (failure !== null || !res.ok) {
        wantJoin.current = false;
        teardown();
        setPhase("prejoin");
        setJoinError(failure);
        reloadRef.current();
        return;
      }
      teardown();
      const mesh = new CallMesh({
        selfId: res.selfId,
        iceServers: res.iceServers,
        send: (to, data) => s.emit("call:signal", { to, data }),
        onChange: () => {
          if (meshRef.current === mesh) setPeers(mesh.snapshot());
        },
      });
      meshRef.current = mesh;
      const cur = mediaRef.current;
      mesh.setLocalTracks(cur.audioTrack, cur.outgoingVideo);
      lastSent.current = { audio, video, screen: false };
      setMaxParticipants(res.maxParticipants);
      setParticipants(res.participants);
      setPhase("call");
      for (const p of res.participants) mesh.connect(p.socketId);
    });
  }, [socket, courseId, teardown]);
  const joinRef = useRef(join);
  joinRef.current = join;

  // One socket for this page, with the same auth/reconnect handling as the community chat.
  useEffect(() => {
    const s = createChatSocket();
    let retry: number | undefined;
    let attempt = 0;
    let done = false;
    let warnedTooMany = false;

    const expire = () => {
      if (done) return;
      done = true;
      window.clearTimeout(retry);
      wantJoin.current = false;
      setConnected(false);
      setSockError("Sessiya tugadi. Qaytadan kiring.");
      toast({ tone: "danger", title: "Sessiya tugadi", body: "Qaytadan tizimga kiring." });
      s.disconnect();
      logout();
    };

    s.on("connect", () => {
      attempt = 0;
      warnedTooMany = false;
      setConnected(true);
      setSockError(null);
      if (wantJoin.current) joinRef.current();
    });
    s.on("disconnect", () => {
      setConnected(false);
      // The server dropped us from the room; peers close their side. Rejoin on reconnect.
      if (meshRef.current) {
        meshRef.current.close();
        meshRef.current = null;
        setPeers([]);
        setParticipants([]);
        lastSent.current = null;
      }
      if (wantJoin.current) setRejoining(true);
    });
    s.on("connect_error", (err) => {
      setConnected(false);
      if (err.message === SOCKET_UNAUTHORIZED) {
        expire();
        return;
      }
      if (err.message === SOCKET_TOO_MANY) {
        setSockError("Juda ko'p ochiq oyna. Boshqa oynalarni yoping.");
        if (!warnedTooMany) {
          warnedTooMany = true;
          toast({ tone: "info", title: "Juda ko'p ochiq oyna", body: "Jonli xona uchun boshqa oynalarni yoping." });
        }
      }
      if (!s.active && !done) {
        window.clearTimeout(retry);
        retry = window.setTimeout(
          () => {
            if (!done) s.connect();
          },
          Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** attempt++),
        );
      }
    });
    s.on("auth:expired", expire);
    s.on("auth:revoked", () => {
      window.clearTimeout(retry);
      retry = window.setTimeout(() => {
        if (!done) s.connect();
      }, 1500);
    });

    s.on("call:participant-joined", (p) => {
      setParticipants((list) => [...list.filter((x) => x.socketId !== p.socketId), p]);
    });
    s.on("call:participant-left", ({ socketId }) => {
      setParticipants((list) => list.filter((x) => x.socketId !== socketId));
      meshRef.current?.removePeer(socketId);
    });
    s.on("call:state", (p) => {
      if (p.socketId === s.id) return;
      setParticipants((list) => list.map((x) => (x.socketId === p.socketId ? p : x)));
    });
    s.on("call:signal", ({ from, data }) => {
      meshRef.current?.handleSignal(from, data);
    });
    s.on("call:ended", ({ reason }) => {
      wantJoin.current = false;
      meshRef.current?.close();
      meshRef.current = null;
      setPeers([]);
      setParticipants([]);
      setRejoining(false);
      mediaRef.current.stopAll();
      setLeftReason(reason);
      setPhase("left");
    });

    s.connect();
    setSocket(s);
    return () => {
      done = true;
      wantJoin.current = false;
      window.clearTimeout(retry);
      s.removeAllListeners();
      s.disconnect();
    };
  }, [toast, logout]);

  // Unmount / route change: close every peer connection (tracks are stopped by useLocalMedia).
  useEffect(
    () => () => {
      meshRef.current?.close();
      meshRef.current = null;
    },
    [],
  );

  // Send whatever is current: mic track, camera or screen.
  useEffect(() => {
    if (phase === "call") meshRef.current?.setLocalTracks(media.audioTrack, media.outgoingVideo);
  }, [phase, media.audioTrack, media.outgoingVideo]);

  // Tell the room about mic/camera/screen changes (coalesced).
  const myAudio = media.micOn && media.audioTrack !== null;
  const myVideo = media.camOn;
  const myScreen = media.screenTrack !== null;
  useEffect(() => {
    if (phase !== "call" || !socket) return;
    const prev = lastSent.current;
    if (prev && prev.audio === myAudio && prev.video === myVideo && prev.screen === myScreen) return;
    const t = window.setTimeout(() => {
      lastSent.current = { audio: myAudio, video: myVideo, screen: myScreen };
      socket.emit("call:state", lastSent.current);
    }, 150);
    return () => window.clearTimeout(t);
  }, [phase, socket, myAudio, myVideo, myScreen]);

  // Keep the "who's here" line fresh before joining.
  useEffect(() => {
    if (phase !== "prejoin") return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") reloadRef.current();
    }, ROOM_POLL_MS);
    return () => window.clearInterval(id);
  }, [phase]);

  const leave = useCallback(() => {
    wantJoin.current = false;
    socket?.emit("call:leave");
    teardown();
    setRejoining(false);
    media.stopAll();
    setLeftReason("left");
    setPhase("left");
  }, [socket, teardown, media]);

  const backToLobby = () => {
    setLeftReason(null);
    setJoinError(null);
    media.restart();
    reloadRoom();
    setPhase("prejoin");
  };

  const toggleScreen = async () => {
    if (media.screenTrack) {
      media.stopScreen();
      return;
    }
    const issue = await media.startScreen();
    // "denied" is also what a cancelled picker reports: nothing to say.
    if (issue && issue !== "denied") {
      toast({ tone: "danger", title: "Ekranni ulashib bo'lmadi", body: "Brauzeringiz yoki tizim ruxsati bunga yo'l qo'ymadi." });
    }
  };

  // Media for tiles and the speaking meter.
  const localAudio = useMemo(() => (media.audioTrack ? new MediaStream([media.audioTrack]) : null), [media.audioTrack]);
  const localVideo = useMemo(
    () => (media.outgoingVideo ? new MediaStream([media.outgoingVideo]) : null),
    [media.outgoingVideo],
  );
  const peerById = useMemo(() => new Map(peers.map((p) => [p.socketId, p])), [peers]);
  const meterStreams = useMemo(() => {
    const m = new Map<string, MediaStream | null>([["self", localAudio]]);
    for (const p of peers) m.set(p.socketId, p.stream);
    return m;
  }, [localAudio, peers]);
  const inCall = phase === "call" || rejoining;
  const { active, speaking } = useActiveSpeaker(meterStreams, inCall);

  // Keep the course tab badge in step with what this page knows.
  const knownCount = phase === "call" ? participants.length + 1 : phase === "prejoin" ? (room?.count ?? null) : null;
  useEffect(() => {
    if (knownCount !== null) announceLiveCount(courseId, knownCount);
  }, [courseId, knownCount]);

  if (phase === "left") {
    return (
      <div className="live-left">
        <EmptyState
          icon={<Video size={28} />}
          title={leftReason === "joined_elsewhere" ? "Siz boshqa oynadan qo'shildingiz" : leftReason === "unenrolled" ? "Siz kursdan chiqdingiz" : "Siz xonadan chiqdingiz"}
          action={
            leftReason === "unenrolled" ? (
              <Link to={`/courses/${courseId}`} className="c-btn c-btn--primary">
                Kursga o'tish
              </Link>
            ) : (
              <div className="live-left__actions">
                <Button icon={<RefreshCw size={16} aria-hidden />} onClick={backToLobby}>
                  Qayta qo'shilish
                </Button>
                <Link to={`/courses/${courseId}`} className="c-btn c-btn--secondary">
                  Darslarga qaytish
                </Link>
              </div>
            )
          }
        >
          Kamera va mikrofon o'chirildi.
        </EmptyState>
      </div>
    );
  }

  if (!inCall) {
    return (
      <PreJoin
        me={me}
        media={media}
        room={room}
        connected={connected}
        connError={sockError}
        joining={phase === "joining" || media.starting}
        joinError={joinError}
        onJoin={join}
      />
    );
  }

  const count = participants.length + 1;
  return (
    <section className="live-call" aria-label="Jonli xona">
      <div className="live-call__bar">
        <Badge tone="success" icon={<Radio size={14} aria-hidden />}>
          Jonli
        </Badge>
        <span className="muted tabular" aria-live="polite">
          {count}/{maxParticipants} ishtirokchi
        </span>
        {(rejoining || !connected) && (
          <span className="live-call__reconnecting" role="status">
            <span className="c-spinner" aria-hidden /> Qayta ulanmoqda…
          </span>
        )}
      </div>

      <div className="live-grid" data-count={Math.min(count, 6)}>
        <VideoTile
          id="self"
          userId={me.id}
          name={`${me.displayName} (siz)`}
          stream={localVideo}
          audio={myAudio}
          video={myVideo}
          screen={myScreen}
          local
          connection="self"
          speaking={speaking.has("self")}
          active={active === "self" && count > 1}
        />
        {participants.map((p) => {
          const peer = peerById.get(p.socketId);
          return (
            <VideoTile
              key={p.socketId}
              id={p.socketId}
              userId={p.userId}
              name={p.displayName}
              stream={peer?.stream ?? null}
              audio={p.audio}
              video={p.video}
              screen={p.screen}
              local={false}
              connection={peer?.state ?? "new"}
              speaking={speaking.has(p.socketId)}
              active={active === p.socketId}
            />
          );
        })}
      </div>

      {participants.length === 0 && !rejoining && (
        <p className="live-call__alone muted">Hozircha xonada faqat siz. Kursdoshlaringiz qo'shilishi bilan shu yerda ko'rinadi.</p>
      )}
      <p className="live-note">
        <Lock size={14} aria-hidden />
        <span>Video to'g'ridan-to'g'ri ishtirokchilar o'rtasida uzatiladi va yozib olinmaydi.</span>
      </p>

      <CallControls
        micOn={media.micOn}
        micAvailable={media.audioTrack !== null}
        micBusy={media.micBusy}
        camOn={media.camOn}
        camBusy={media.camBusy}
        screenOn={myScreen}
        canShareScreen={media.canShareScreen}
        onMic={() => media.setMicOn(!(media.micOn && media.audioTrack))}
        onCam={() => media.setCamOn(!media.camOn)}
        onScreen={() => void toggleScreen()}
        onLeave={leave}
      />
    </section>
  );
}
