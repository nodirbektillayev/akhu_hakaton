// Live PvP duel: /duel?topic=<id> (or /duel?course=<id>). Two learners answer the same 5
// questions at the same time over Socket.IO; the server times, scores and reveals answers.
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Swords, WifiOff } from "lucide-react";
import { errorMessage } from "../api/client";
import {
  LAST_REVEAL_MS,
  duelApi,
  type DuelFinished,
  type DuelMatch,
  type DuelOpponent,
  type DuelPlayer,
  type DuelSnapshot,
  type DuelTopic,
  type MyDuels,
} from "../api/duel";
import { SOCKET_TOO_MANY, SOCKET_UNAUTHORIZED, ackError, createChatSocket, type Ack, type ChatSocket } from "../api/socket";
import { DuelArena, toLiveMatch, type LiveMatch } from "../components/duel/DuelArena";
import { DuelLobby } from "../components/duel/DuelLobby";
import { DuelResult } from "../components/duel/DuelResult";
import { DuelChallenging, DuelInvites, DuelSearching, type LiveInvite } from "../components/duel/DuelWaiting";
import { Alert, useToast } from "../components/ui";
import { useActivity } from "../state/activity";
import { useAuth } from "../state/auth";
import "./duel.css";

const RETRY_BASE_MS = 1000;
const RETRY_MAX_MS = 15000;

type Stage =
  | { kind: "lobby" }
  | { kind: "searching"; topicId: number; since: number; botOffered: boolean }
  | { kind: "challenging"; challengeId: string; topicId: number; to: DuelPlayer | null; until: number }
  | { kind: "match" }
  | { kind: "finished"; result: DuelFinished };

type Message = { tone: "info" | "warning" | "danger"; text: string } | null;

/** Emit with an ack and a timeout; resolves to the ack or a synthetic timeout error. */
function emitAck<T extends object>(socket: ChatSocket, event: string, payload: object): Promise<Ack<T>> {
  // The typed socket API cannot express a dynamic event name; payload shapes are checked by callers.
  const s = socket as unknown as {
    timeout: (ms: number) => { emitWithAck: (e: string, p: unknown) => Promise<Ack<T>> };
  };
  return s
    .timeout(8000)
    .emitWithAck(event, payload)
    .catch(() => ({ ok: false as const, error: { code: "TIMEOUT", message: "Server javob bermadi. Qayta urinib ko'ring." } }));
}

const errorText = (code: string, fallback: string): string => {
  switch (code) {
    case "TOPIC_NOT_PASSED":
    case "VIDEO_NOT_WATCHED":
      return "Duel uchun avval shu mavzu Battle'idan o'ting.";
    case "OPPONENT_NOT_READY":
      return "Bu kursdosh mavzu Battle'idan hali o'tmagan.";
    case "OPPONENT_BUSY":
      return "Kursdoshingiz hozir boshqa duelda.";
    case "ALREADY_IN_DUEL":
      return "Siz allaqachon duel o'ynayapsiz.";
    case "CHALLENGE_NOT_FOUND":
      return "Taklif muddati o'tgan yoki bekor qilingan.";
    case "RATE_LIMITED":
      return "Juda tez-tez urinyapsiz. Biroz kuting.";
    default:
      return fallback;
  }
};

export default function DuelPage() {
  const [params, setParams] = useSearchParams();
  const { logout } = useAuth();
  const toast = useToast();
  const { refresh } = useActivity();
  const topicParam = Number(params.get("topic")) || null;
  const courseParam = Number(params.get("course")) || null;

  const [socket, setSocket] = useState<ChatSocket | null>(null);
  const [connected, setConnected] = useState(false);
  const [sockError, setSockError] = useState<string | null>(null);

  const [topics, setTopics] = useState<DuelTopic[] | null>(null);
  const [topicsError, setTopicsError] = useState<string | null>(null);
  const [me, setMe] = useState<MyDuels | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(topicParam);

  const [stage, setStage] = useState<Stage>({ kind: "lobby" });
  const [match, setMatch] = useState<LiveMatch | null>(null);
  const [invites, setInvites] = useState<LiveInvite[]>([]);
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const stageRef = useRef(stage);
  stageRef.current = stage;
  const matchRef = useRef(match);
  matchRef.current = match;
  const finishTimer = useRef<number | undefined>(undefined);

  // ---- REST data ----
  const loadLobby = useCallback(() => {
    duelApi
      .topics(courseParam)
      .then((r) => {
        setTopics(r.topics);
        setTopicsError(null);
      })
      .catch((e) => setTopicsError(errorMessage(e)));
    duelApi
      .me()
      .then(setMe)
      .catch(() => undefined);
  }, [courseParam]);
  useEffect(loadLobby, [loadLobby]);

  // Default selection: the topic from the URL, else the first ready topic.
  useEffect(() => {
    if (!topics) return;
    setSelectedId((cur) => {
      if (cur && topics.some((t) => t.id === cur)) return cur;
      return topics.find((t) => t.ready)?.id ?? null;
    });
  }, [topics]);

  const topicTitle = (id: number) => topics?.find((t) => t.id === id)?.title ?? match?.topic.title ?? "Mavzu";

  // ---- state transitions from server events ----
  const enterMatch = useCallback((m: DuelMatch) => {
    window.clearTimeout(finishTimer.current);
    setMatch(toLiveMatch(m));
    setStage({ kind: "match" });
    setMessage(null);
  }, []);

  const applySnapshot = useCallback(
    (snap: DuelSnapshot, s: ChatSocket) => {
      const now = performance.now();
      setInvites(snap.incoming.map((i) => ({ ...i, until: now + i.expiresInMs })));
      if (snap.match) {
        enterMatch(snap.match);
        return;
      }
      const cur = stageRef.current;
      if (snap.queue) {
        setStage({ kind: "searching", topicId: snap.queue.topicId, since: now - snap.queue.waitedMs, botOffered: snap.queue.botOffered });
        return;
      }
      if (snap.outgoing) {
        setStage({
          kind: "challenging",
          challengeId: snap.outgoing.challengeId,
          topicId: snap.outgoing.topicId,
          to: snap.outgoing.to,
          until: now + snap.outgoing.expiresInMs,
        });
        return;
      }
      if (cur.kind === "match") {
        // The duel ended while we were away (e.g. the grace period ran out).
        setMatch(null);
        setStage({ kind: "lobby" });
        setMessage({ tone: "warning", text: "Aloqa uzilgan paytda duel yakunlandi." });
        loadLobby();
      } else if (cur.kind === "searching") {
        // The server drops the queue entry when the connection is lost: queue again.
        void emitAck(s, "duel:queue", { topicId: cur.topicId });
      } else if (cur.kind === "challenging") {
        setStage({ kind: "lobby" });
        setMessage({ tone: "info", text: "Aloqa uzilgani uchun taklif bekor qilindi." });
      }
    },
    [enterMatch, loadLobby],
  );

  // ---- socket lifecycle (same pattern as Community) ----
  useEffect(() => {
    const s = createChatSocket();
    let retry: number | undefined;
    let attempt = 0;
    let done = false;

    const expire = () => {
      if (done) return;
      done = true;
      window.clearTimeout(retry);
      setConnected(false);
      setSockError("Sessiya tugadi. Qaytadan kiring.");
      toast({ tone: "danger", title: "Sessiya tugadi", body: "Qaytadan tizimga kiring." });
      s.disconnect();
      logout();
    };

    s.on("connect", () => {
      attempt = 0;
      setConnected(true);
      setSockError(null);
      void emitAck<DuelSnapshot>(s, "duel:hello", {}).then((res) => {
        if (res.ok) applySnapshot(res, s);
      });
    });
    s.on("disconnect", () => setConnected(false));
    s.on("connect_error", (err) => {
      setConnected(false);
      if (err.message === SOCKET_UNAUTHORIZED) {
        expire();
        return;
      }
      if (err.message === SOCKET_TOO_MANY) setSockError("Juda ko'p ochiq oyna. Boshqa oynalarni yoping.");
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

    // ---- duel events ----
    s.on("duel:matched", enterMatch);
    s.on("duel:question", (q) => {
      setMatch((m) =>
        m && m.matchId === q.matchId
          ? {
              ...m,
              phase: "question",
              round: q.round,
              question: q,
              origin: performance.now() - q.elapsedMs,
              nextAt: null,
              myAnswer: null,
              answeredUserIds: [],
              lastResult: null,
            }
          : m,
      );
    });
    s.on("duel:answered", (p) => {
      setMatch((m) =>
        m && m.matchId === p.matchId && m.round === p.round && !m.answeredUserIds.includes(p.userId)
          ? { ...m, answeredUserIds: [...m.answeredUserIds, p.userId] }
          : m,
      );
    });
    s.on("duel:round_result", (r) => {
      setMatch((m) => {
        if (!m || m.matchId !== r.matchId) return m;
        const players = m.players.map((p) => {
          const a = r.answers.find((x) => x.userId === p.id);
          return {
            ...p,
            score: r.scores.find((x) => x.userId === p.id)?.score ?? p.score,
            correctCount: p.correctCount + (a?.correct ? 1 : 0),
          };
        });
        return {
          ...m,
          players,
          phase: "reveal",
          lastResult: r,
          rounds: [...m.rounds, r],
          nextAt: r.nextInMs === null ? null : performance.now() + r.nextInMs,
        };
      });
    });
    s.on("duel:finished", (f) => {
      const m = matchRef.current;
      const show = () => {
        setStage({ kind: "finished", result: f });
        setMatch(null);
        if (f.coinsAwarded > 0) toast({ tone: "coin", title: `+${f.coinsAwarded} coin!`, body: "Duel g'alabasi uchun mukofot." });
        void refresh();
        loadLobby();
      };
      window.clearTimeout(finishTimer.current);
      // Let the last round's reveal be seen before the final screen.
      if (f.reason === "completed" && m && m.matchId === f.matchId) finishTimer.current = window.setTimeout(show, LAST_REVEAL_MS);
      else show();
    });
    s.on("duel:opponent_status", (p) => {
      setMatch((m) => {
        if (!m || m.matchId !== p.matchId) return m;
        const graceUntil = { ...m.graceUntil };
        if (p.connected || p.graceMs === null) delete graceUntil[p.userId];
        else graceUntil[p.userId] = performance.now() + p.graceMs;
        return {
          ...m,
          graceUntil,
          players: m.players.map((x) => (x.id === p.userId ? { ...x, connected: p.connected } : x)),
        };
      });
    });
    s.on("duel:bot_offer", (p) => {
      setStage((st) => (st.kind === "searching" && st.topicId === p.topicId ? { ...st, botOffered: true } : st));
    });
    s.on("duel:queue_expired", (p) => {
      setStage((st) => (st.kind === "searching" && st.topicId === p.topicId ? { kind: "lobby" } : st));
      setMessage({
        tone: "info",
        text: p.reason === "timeout" ? "Raqib topilmadi. Keyinroq qayta urinib ko'ring yoki kursdoshingizni chaqiring." : "Duelni boshlab bo'lmadi.",
      });
    });
    s.on("duel:invite", (inv) => {
      setInvites((list) => [
        ...list.filter((x) => x.challengeId !== inv.challengeId),
        { ...inv, until: performance.now() + inv.expiresInMs },
      ]);
    });
    s.on("duel:challenge_update", (u) => {
      setInvites((list) => list.filter((x) => x.challengeId !== u.challengeId));
      const st = stageRef.current;
      if (st.kind === "challenging" && st.challengeId === u.challengeId && u.status !== "accepted") {
        setStage({ kind: "lobby" });
        setMessage({
          tone: u.status === "declined" ? "warning" : "info",
          text:
            u.status === "declined"
              ? `${st.to?.displayName ?? "Kursdoshingiz"} taklifni rad etdi.`
              : u.status === "expired"
                ? "Taklif muddati tugadi — javob bo'lmadi."
                : "Taklif bekor qilindi.",
        });
      }
    });

    s.connect();
    setSocket(s);
    return () => {
      done = true;
      window.clearTimeout(retry);
      window.clearTimeout(finishTimer.current);
      s.removeAllListeners();
      s.disconnect();
    };
  }, [toast, logout, refresh, enterMatch, applySnapshot, loadLobby]);

  // ---- actions ----
  const fail = (res: Ack) => {
    if (res.ok) return;
    const e = ackError(res.error);
    setMessage({ tone: "danger", text: errorText(e.code, e.message) });
  };

  const search = useCallback(
    async (topicId: number) => {
      if (!socket) return;
      setBusy("search");
      setMessage(null);
      const res = await emitAck<{ status: string }>(socket, "duel:queue", { topicId });
      setBusy(null);
      if (!res.ok) return fail(res);
      if (res.status === "waiting" && stageRef.current.kind !== "match") {
        setStage({ kind: "searching", topicId, since: performance.now(), botOffered: false });
      }
    },
    [socket],
  );

  const cancelWaiting = useCallback(async () => {
    if (socket) await emitAck(socket, "duel:cancel", {});
    setStage({ kind: "lobby" });
    loadLobby();
  }, [socket, loadLobby]);

  const challenge = useCallback(
    async (topicId: number, opponent: DuelPlayer | DuelOpponent) => {
      if (!socket) return;
      setBusy("challenge");
      setMessage(null);
      const res = await emitAck<{ status: string; challengeId?: string; expiresInMs?: number; to?: DuelPlayer }>(
        socket,
        "duel:challenge",
        { topicId, userId: opponent.id },
      );
      setBusy(null);
      if (!res.ok) return fail(res);
      if (res.status === "sent" && res.challengeId && stageRef.current.kind !== "match") {
        setStage({
          kind: "challenging",
          challengeId: res.challengeId,
          topicId,
          to: res.to ?? { id: opponent.id, displayName: opponent.displayName, rank: opponent.rank },
          until: performance.now() + (res.expiresInMs ?? 30000),
        });
      }
    },
    [socket],
  );

  const respond = useCallback(
    async (inv: LiveInvite, accept: boolean) => {
      if (!socket) return;
      setBusy(inv.challengeId);
      const res = await emitAck(socket, "duel:respond", { challengeId: inv.challengeId, accept });
      setBusy(null);
      setInvites((list) => list.filter((x) => x.challengeId !== inv.challengeId));
      if (!res.ok) fail(res);
    },
    [socket],
  );

  const answer = useCallback(
    (choice: number) => {
      const m = matchRef.current;
      if (!socket || !m || !m.question || m.myAnswer !== null || m.phase !== "question") return;
      const round = m.question.round;
      setMatch((cur) => (cur && cur.matchId === m.matchId && cur.round === round ? { ...cur, myAnswer: choice } : cur));
      void emitAck(socket, "duel:answer", { matchId: m.matchId, round, choice }).then((res) => {
        if (res.ok) return;
        // Round already closed / answered elsewhere: the server's events keep us in sync.
        if (["ROUND_CLOSED", "WRONG_ROUND", "ALREADY_ANSWERED"].includes(res.error.code)) return;
        setMatch((cur) => (cur && cur.matchId === m.matchId && cur.round === round ? { ...cur, myAnswer: null } : cur));
        toast({ tone: "danger", title: "Javob yuborilmadi", body: res.error.message });
      });
    },
    [socket, toast],
  );

  const forfeit = useCallback(() => {
    const m = matchRef.current;
    if (socket && m) void emitAck(socket, "duel:forfeit", { matchId: m.matchId });
  }, [socket]);

  const selectTopic = (id: number) => {
    setSelectedId(id);
    const next = new URLSearchParams(params);
    next.set("topic", String(id));
    setParams(next, { replace: true });
  };

  // ---- render ----
  const botHref = (topicId: number) => {
    const t = topics?.find((x) => x.id === topicId);
    return t ? `/courses/${t.courseId}/topics/${t.id}` : null;
  };
  const showInvites = stage.kind !== "match" && stage.kind !== "challenging";

  return (
    <div className="duel-page">
      <header className="duel-head">
        <span className="duel-head__icon" aria-hidden>
          <Swords size={22} />
        </span>
        <div className="duel-head__text">
          <h1>Duel</h1>
          <p className="muted">Kursdoshingiz bilan jonli bellashuv: bir xil 5 savol, kim tez va to'g'ri javob bersa — o'sha yutadi.</p>
        </div>
      </header>

      {!connected && (
        <div className="duel-conn" role="status">
          <WifiOff size={16} aria-hidden />
          {sockError ?? "Serverga ulanmoqda…"}
        </div>
      )}

      {showInvites && <DuelInvites invites={invites} busyId={busy} onRespond={respond} />}

      <div aria-live="polite">{message && <Alert tone={message.tone}>{message.text}</Alert>}</div>

      {stage.kind === "lobby" && (
        <DuelLobby
          topics={topics}
          topicsError={topicsError}
          selectedId={selectedId}
          onSelect={selectTopic}
          onSearch={search}
          onChallenge={challenge}
          searching={busy === "search" || busy === "challenge"}
          connected={connected}
          me={me}
        />
      )}

      {stage.kind === "searching" && (
        <section className="c-card duel-stage" aria-label="Raqib qidirish">
          <DuelSearching
            topicTitle={topicTitle(stage.topicId)}
            since={stage.since}
            botOffered={stage.botOffered}
            botHref={botHref(stage.topicId)}
            onCancel={cancelWaiting}
          />
        </section>
      )}

      {stage.kind === "challenging" && (
        <section className="c-card duel-stage" aria-label="Taklif">
          <DuelChallenging to={stage.to} topicTitle={topicTitle(stage.topicId)} until={stage.until} onCancel={cancelWaiting} />
        </section>
      )}

      {stage.kind === "match" && match && (
        <section className="c-card duel-stage" aria-label={`Duel: ${match.topic.title}`}>
          <DuelArena match={match} onAnswer={answer} onForfeit={forfeit} />
        </section>
      )}

      {stage.kind === "finished" && (
        <section className="c-card duel-stage" aria-label="Duel natijasi">
          <DuelResult
            result={stage.result}
            rematchBusy={busy === "challenge"}
            onRematch={() => {
              const opp = stage.result.players.find((p) => p.id !== stage.result.you);
              if (opp) void challenge(stage.result.topic.id, opp);
            }}
            onNewOpponent={() => void search(stage.result.topic.id)}
            onLobby={() => {
              setStage({ kind: "lobby" });
              setMessage(null);
            }}
          />
        </section>
      )}
    </div>
  );
}
