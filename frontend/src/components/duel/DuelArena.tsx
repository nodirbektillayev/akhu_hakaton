// Live duel: intro → 5 rounds (question, both players' progress, round reveal).
// Everything here is display only: the server times answers and decides correctness.
import { useEffect, useRef, useState } from "react";
import { Check, Flag, Timer, UserRound, WifiOff, X } from "lucide-react";
import type { DuelMatch, DuelPlayer, DuelRoundResult } from "../../api/duel";
import { scrollBehavior } from "../../lib/motion";
import { Avatar, Button, ConfirmDialog, cx } from "../ui";
import { PlayerCard, secondsLeft, useNow } from "./parts";
import "../Battle.css";

const LETTERS = ["A", "B", "C", "D"];
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** Client-side view of a match: the server's view plus local clock anchors. */
export interface LiveMatch extends DuelMatch {
  /** performance.now() at which the server started the current question's clock. */
  origin: number;
  /** performance.now() at which the next question is expected (intro / reveal). */
  nextAt: number | null;
  /** Result of the round just closed (shown until the next question arrives). */
  lastResult: DuelRoundResult | null;
  /** userId -> performance.now() deadline of a disconnected player's grace period. */
  graceUntil: Record<number, number>;
}

export function toLiveMatch(m: DuelMatch, now = performance.now()): LiveMatch {
  return {
    ...m,
    origin: now - (m.question?.elapsedMs ?? 0),
    nextAt: m.nextInMs === null ? null : now + m.nextInMs,
    lastResult: m.phase === "reveal" ? (m.rounds[m.rounds.length - 1] ?? null) : null,
    graceUntil: {},
  };
}

function Intro({ match, me, opp, now }: { match: LiveMatch; me: DuelPlayer; opp: DuelPlayer; now: number }) {
  const left = secondsLeft(match.nextAt, now);
  return (
    <div className="duel-intro" role="status" aria-live="polite">
      <p className="duel-intro__topic">{match.topic.title}</p>
      <div className="duel-intro__row">
        <PlayerCard player={me} label="Siz" />
        <span className="duel-intro__vs" aria-hidden>
          VS
        </span>
        <PlayerCard player={opp} align="end" />
      </div>
      <p className="duel-intro__count">
        <span className="sr-only">Raqib topildi: {opp.displayName}. </span>
        Boshlanishiga <span className="tabular duel-intro__num">{left || "…"}</span>
      </p>
      <p className="subtle duel-intro__hint">5 ta savol · har biriga 20 soniya · tez va to'g'ri javob ko'proq ball</p>
    </div>
  );
}

function Scoreboard({ match, me, opp }: { match: LiveMatch; me: LiveMatch["players"][number]; opp: LiveMatch["players"][number] }) {
  const total = me.score + opp.score;
  const share = total === 0 ? 50 : Math.round((me.score / total) * 100);
  return (
    <div className="battle-vs duel-vs">
      <div className="battle-vs__row">
        <div className="battle-vs__side">
          <Avatar name={me.displayName} id={me.id} size="lg" />
          <div className="battle-vs__who">
            <span className="battle-vs__name">Siz</span>
            <span className="battle-vs__score tabular">
              <span className="sr-only">ball: </span>
              {me.score}
            </span>
          </div>
        </div>
        <span className="battle-vs__mid tabular" aria-hidden>
          {Math.min(match.round + 1, match.totalRounds)}/{match.totalRounds}
        </span>
        <div className="battle-vs__side battle-vs__side--bot">
          <div className="battle-vs__who">
            <span className="battle-vs__name">{opp.displayName}</span>
            <span className="battle-vs__score tabular">
              <span className="sr-only">ball: </span>
              {opp.score}
            </span>
          </div>
          <Avatar name={opp.displayName} id={opp.id} size="lg" />
        </div>
      </div>
      <div className="battle-tug" aria-hidden>
        <div className="battle-tug__user" style={{ width: `${share}%` }} />
      </div>
    </div>
  );
}

function RoundRows({ result, me, opp }: { result: DuelRoundResult; me: DuelPlayer; opp: DuelPlayer }) {
  const row = (p: DuelPlayer, label: string) => {
    const a = result.answers.find((x) => x.userId === p.id);
    if (!a) return null;
    const timedOut = a.choice === null;
    return (
      <li className="battle-round__row" data-correct={a.correct} key={p.id}>
        <Avatar name={p.displayName} id={p.id} size="sm" />
        <span className="battle-round__name">{label}</span>
        <span className="battle-round__verdict">
          {a.correct ? <Check size={16} aria-hidden /> : <X size={16} aria-hidden />}
          {timedOut ? "Javob yo'q" : a.correct ? "To'g'ri" : "Noto'g'ri"}
        </span>
        <span className="battle-round__points tabular">+{a.points}</span>
        <span className="battle-round__time subtle tabular">{timedOut ? "—" : secs(a.timeMs)}</span>
      </li>
    );
  };
  return (
    <ul className="battle-round" aria-label="Raund natijasi">
      {row(me, "Siz")}
      {row(opp, opp.displayName)}
    </ul>
  );
}

export function DuelArena({
  match,
  onAnswer,
  onForfeit,
}: {
  match: LiveMatch;
  onAnswer: (choice: number) => void;
  onForfeit: () => void;
}) {
  const me = match.players.find((p) => p.id === match.you)!;
  const opp = match.players.find((p) => p.id !== match.you)!;
  const ticking = match.phase === "intro" || match.phase === "question" || Object.keys(match.graceUntil).length > 0;
  const now = useNow(ticking, 100);
  const [confirmForfeit, setConfirmForfeit] = useState(false);
  const [announce, setAnnounce] = useState("");
  const questionRef = useRef<HTMLHeadingElement>(null);

  const q = match.question;
  const result = match.lastResult && q && match.lastResult.round === q.round ? match.lastResult : null;
  const elapsed = now - match.origin;
  const remainingMs = q ? Math.max(0, Math.min(q.timeLimitMs, q.timeLimitMs - elapsed)) : 0;
  const answered = match.myAnswer !== null;
  const timeUp = q !== null && remainingMs <= 0;
  const canAnswer = match.phase === "question" && q !== null && !answered && !timeUp;
  const oppAnswered = match.answeredUserIds.includes(opp.id);
  const oppGrace = match.graceUntil[opp.id];
  const oppOffline = !opp.connected;

  // New question: announce + focus.
  useEffect(() => {
    if (!q || match.phase !== "question") return;
    setAnnounce(`Savol ${q.round + 1} / ${q.total}: ${q.question}`);
    questionRef.current?.focus({ preventScroll: true });
    questionRef.current?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q?.matchId, q?.round]);

  // Round result: one polite message with both answers.
  useEffect(() => {
    if (!result) return;
    const mine = result.answers.find((a) => a.userId === me.id);
    const theirs = result.answers.find((a) => a.userId === opp.id);
    const verdict = (a: typeof mine) => (!a || a.choice === null ? "javob yo'q" : a.correct ? "to'g'ri" : "noto'g'ri");
    const myScore = result.scores.find((s) => s.userId === me.id)?.score ?? 0;
    const oppScore = result.scores.find((s) => s.userId === opp.id)?.score ?? 0;
    setAnnounce(
      `To'g'ri javob: ${LETTERS[result.correctIndex]}. Siz: ${verdict(mine)}, +${mine?.points ?? 0}. ` +
        `${opp.displayName}: ${verdict(theirs)}, +${theirs?.points ?? 0}. Hisob ${myScore}:${oppScore}.`,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result?.matchId, result?.round]);

  // Opponent connection changes are announced too.
  useEffect(() => {
    if (match.phase === "intro") return;
    setAnnounce(oppOffline ? `${opp.displayName} aloqani yo'qotdi.` : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [oppOffline]);

  // Keyboard: 1–4.
  useEffect(() => {
    if (!canAnswer || !q) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (document.querySelector("dialog[open]")) return;
      const k = Number(e.key);
      if (Number.isInteger(k) && k >= 1 && k <= Math.min(4, q.options.length)) {
        e.preventDefault();
        onAnswer(k - 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canAnswer, q, onAnswer]);

  if (match.phase === "intro") {
    return (
      <div className="duel-arena">
        <Intro match={match} me={me} opp={opp} now={now} />
      </div>
    );
  }
  if (!q) {
    // Resumed between rounds: the next question is on its way.
    return (
      <div className="duel-arena battle-arena">
        <Scoreboard match={match} me={me} opp={opp} />
        <p className="duel-waiting" role="status">
          Keyingi savol tayyorlanmoqda…
        </p>
      </div>
    );
  }

  const limit = q.timeLimitMs;
  const timePct = result ? 0 : (remainingMs / limit) * 100;
  const low = !result && remainingMs <= 5000;
  const oppChoice = result?.answers.find((a) => a.userId === opp.id)?.choice ?? null;

  let oppStatus: { text: string; tone: "wait" | "done" | "off" };
  if (oppOffline) {
    const left = oppGrace ? secondsLeft(oppGrace, now) : 0;
    oppStatus = { text: left > 0 ? `Raqib aloqani yo'qotdi · ${left} s` : "Raqib aloqani yo'qotdi", tone: "off" };
  } else if (result) {
    oppStatus = { text: "Raund yopildi", tone: "done" };
  } else if (oppAnswered) {
    oppStatus = { text: "Raqib javob berdi", tone: "done" };
  } else {
    oppStatus = { text: "Raqib o'ylayapti", tone: "wait" };
  }

  return (
    <div className="duel-arena battle-arena">
      <Scoreboard match={match} me={me} opp={opp} />

      <div className="battle-qmeta">
        <span className="battle-qmeta__count tabular">
          Savol {q.round + 1}/{q.total}
        </span>
        <span className={cx("duel-opp-status", `duel-opp-status--${oppStatus.tone}`)}>
          {oppStatus.tone === "off" ? <WifiOff size={14} aria-hidden /> : <UserRound size={14} aria-hidden />}
          {oppStatus.text}
          {oppStatus.tone === "wait" && (
            <span className="battle-dots" aria-hidden>
              <span>.</span>
              <span>.</span>
              <span>.</span>
            </span>
          )}
        </span>
      </div>

      <div className={cx("battle-timer", low && "battle-timer--low")}>
        <Timer size={14} aria-hidden />
        <div className="battle-timer__track" aria-hidden>
          <div className="battle-timer__fill" style={{ width: `${timePct}%` }} />
        </div>
        <span className="battle-timer__text tabular" role="timer" aria-live="off" aria-label="Qolgan vaqt">
          {result ? 0 : Math.ceil(remainingMs / 1000)} s
        </span>
      </div>

      <h2 className="battle-question duel-question" ref={questionRef} tabIndex={-1}>
        {q.question}
      </h2>

      <div className="battle-options" role="group" aria-label="Javob variantlari (1–4 tugmalari)">
        {q.options.map((opt, i) => {
          const picked = match.myAnswer === i;
          let state: string | undefined;
          if (result) {
            if (i === result.correctIndex) state = "correct";
            else if (picked) state = "wrong";
          } else if (picked) {
            state = "picked";
          }
          const oppPicked = result !== null && oppChoice === i;
          return (
            <button
              key={i}
              type="button"
              className="battle-option"
              data-state={state}
              disabled={!canAnswer}
              aria-keyshortcuts={String(i + 1)}
              aria-pressed={picked}
              onClick={() => onAnswer(i)}
            >
              <span className="battle-option__key" aria-hidden>
                {LETTERS[i] ?? i + 1}
              </span>
              <span className="battle-option__text">{opt}</span>
              {oppPicked && (
                <span className="duel-opp-pick" title={`${opp.displayName} tanlovi`}>
                  <Avatar name={opp.displayName} id={opp.id} size="sm" />
                  <span className="sr-only">({opp.displayName} tanlovi)</span>
                </span>
              )}
              {state === "correct" || state === "wrong" ? (
                <span className="battle-option__verdict">
                  {state === "correct" ? <Check size={16} aria-hidden /> : <X size={16} aria-hidden />}
                  <span className="sr-only">{state === "correct" ? "to'g'ri javob" : "sizning noto'g'ri javobingiz"}</span>
                </span>
              ) : (
                <span className="battle-option__hint" aria-hidden>
                  {i + 1}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {!result && (answered || timeUp) && (
        <p className="duel-waiting" role="status">
          {answered ? "Javobingiz qabul qilindi." : "Vaqt tugadi."}{" "}
          {oppAnswered ? "Natija ochilmoqda…" : "Raqib javobi kutilmoqda…"}
        </p>
      )}

      {result && (
        <>
          <RoundRows result={result} me={me} opp={opp} />
          {result.explanation && <p className="duel-explain">{result.explanation}</p>}
        </>
      )}

      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announce}
      </p>

      <div className="duel-arena__foot">
        <p className="battle-kbd-hint subtle">Klaviatura: 1–4 tugmalari bilan javob bering.</p>
        <Button variant="ghost" size="sm" icon={<Flag size={14} aria-hidden />} onClick={() => setConfirmForfeit(true)}>
          Taslim bo'lish
        </Button>
      </div>

      <ConfirmDialog
        open={confirmForfeit}
        title="Duelni tark etasizmi?"
        confirmLabel="Taslim bo'lish"
        cancelLabel="Davom etish"
        danger
        onClose={() => setConfirmForfeit(false)}
        onConfirm={() => {
          setConfirmForfeit(false);
          onForfeit();
        }}
      >
        G'alaba raqibingizga beriladi, siz coin olmaysiz.
      </ConfirmDialog>
    </div>
  );
}
