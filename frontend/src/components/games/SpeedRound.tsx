import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Flame, Lock, Play, Timer, X, Zap } from "lucide-react";
import { ApiError, errorMessage } from "../../api/client";
import { gamesApi, type GamesSummary, type SpeedResult, type SpeedSession } from "../../api/games";
import { useActivity } from "../../state/activity";
import { Alert, Button, Card, EmptyState, useToast, cx } from "../ui";
import { BackToHub, CoursePicker, GameHeader, RewardPanel, Stat, useGameCourse } from "./shared";

const KEYS = ["A", "B", "C", "D"];
/** How long the picked option shows its verdict before the next question. */
const FEEDBACK_MS = 300;

type Phase =
  | { kind: "intro" }
  | { kind: "playing"; session: SpeedSession }
  | { kind: "finished"; session: SpeedSession; result: SpeedResult };

export function SpeedRound({ summary, onChanged }: { summary: GamesSummary; onChanged: () => void }) {
  const { course, select } = useGameCourse(summary.courses, (c) => c.speedReady);
  const [phase, setPhase] = useState<Phase>({ kind: "intro" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const { refresh } = useActivity();
  const seconds = Math.round(summary.rules.speedDurationMs / 1000);

  const begin = useCallback(async () => {
    if (!course) return;
    setBusy(true);
    setError(null);
    try {
      const { session } = await gamesApi.speedStart(course.id);
      setPhase({ kind: "playing", session });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }, [course]);

  const finished = useCallback(
    (session: SpeedSession) => {
      if (!session.result) {
        setPhase({ kind: "intro" });
        onChanged();
        return;
      }
      setPhase({ kind: "finished", session, result: session.result });
      if (session.result.coinsAwarded > 0) {
        toast({ tone: "coin", title: `+${session.result.coinsAwarded} coin!`, body: "Tezkor savollar uchun mukofot." });
        void refresh();
      }
      onChanged();
    },
    [toast, refresh, onChanged],
  );

  const failed = useCallback(
    (message: string) => {
      setPhase({ kind: "intro" });
      setError(message);
      onChanged();
    },
    [onChanged],
  );

  if (phase.kind === "playing") {
    return (
      <div className="gm-page">
        <BackToHub />
        <SpeedPlay key={phase.session.id} initial={phase.session} onFinished={finished} onFailed={failed} />
      </div>
    );
  }

  if (phase.kind === "finished") {
    const r = phase.result;
    return (
      <div className="gm-page">
        <BackToHub />
        <RewardPanel
          title={r.correctCount >= 10 ? "Chaqmoqdek tez!" : "Vaqt tugadi!"}
          reward={r}
          stats={[
            { label: "To'g'ri javoblar", value: `${r.correctCount} / ${r.answered}`, tone: "success" },
            { label: "Eng uzun seriya", value: r.bestStreak, tone: "streak" },
          ]}
          onReplay={() => void begin()}
          replaying={busy}
        >
          <SpeedReview result={r} />
        </RewardPanel>
      </div>
    );
  }

  const ready = Boolean(course?.speedReady);
  return (
    <div className="gm-page">
      <BackToHub />
      <GameHeader
        icon={<Zap size={24} />}
        tone="speed"
        title="Tezkor savollar"
        subtitle={`${seconds} soniyada iloji boricha ko'p savolga to'g'ri javob bering.`}
      />
      {error && <Alert tone="danger">{error}</Alert>}
      {summary.courses.length === 0 ? (
        <EmptyState
          icon={<Zap size={28} />}
          title="Avval kursga yoziling"
          action={
            <Link to="/courses" className="c-btn c-btn--primary">
              Kurslarga o'tish
            </Link>
          }
        >
          Savollar siz Battle'idan o'tgan mavzulardan olinadi.
        </EmptyState>
      ) : (
        <Card className="gm-intro">
          <ul className="gm-rules">
            <li>
              <Timer size={16} aria-hidden /> {seconds} soniya, har bir savolda 4 ta javob.
            </li>
            <li>
              <Check size={16} aria-hidden /> To'g'ri javob +20 ball. Ketma-ket 3 ta — ×2, 6 ta — ×3.
            </li>
            <li>
              <X size={16} aria-hidden /> Xato javob −10 ball va seriya qayta boshlanadi.
            </li>
            <li>
              <Lock size={16} aria-hidden /> To'g'ri javoblar faqat raund tugagach ko'rsatiladi.
            </li>
          </ul>
          <CoursePicker courses={summary.courses} value={course?.id ?? null} onChange={select} disabled={busy} />
          {course && !ready && (
            <Alert tone="info">
              Avval kamida bitta mavzu Battle'idan o'ting — savollar o'tilgan mavzulardan olinadi.{" "}
              <Link to={`/courses/${course.id}`}>Kursga o'tish</Link>
            </Alert>
          )}
          <div className="gm-intro__actions">
            <Button size="lg" icon={<Play size={18} aria-hidden />} onClick={() => void begin()} loading={busy} disabled={!ready}>
              Boshlash
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ play */

function SpeedPlay({
  initial,
  onFinished,
  onFailed,
}: {
  initial: SpeedSession;
  onFinished: (s: SpeedSession) => void;
  onFailed: (message: string) => void;
}) {
  const [session, setSession] = useState(initial);
  const [question, setQuestion] = useState(initial.question);
  const [feedback, setFeedback] = useState<{ choice: number; correct: boolean; points: number } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const deadline = useRef(performance.now() + initial.remainingMs);
  const [remaining, setRemaining] = useState(initial.remainingMs);
  const ending = useRef(false);
  const inflight = useRef<Promise<unknown> | null>(null);
  const timers = useRef<number[]>([]);
  const questionRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const end = useCallback(async () => {
    if (ending.current) return;
    ending.current = true;
    if (inflight.current) await inflight.current.catch(() => undefined);
    try {
      const { session: done } = await gamesApi.speedFinish(session.id);
      onFinished(done);
    } catch (e) {
      onFailed(errorMessage(e));
    }
  }, [session.id, onFinished, onFailed]);

  // Countdown anchored to the server's remaining time.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const left = Math.max(0, deadline.current - performance.now());
      setRemaining(left);
      if (left <= 0) {
        void end();
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [end]);

  const secondsLeft = Math.ceil(remaining / 1000);
  useEffect(() => {
    if (secondsLeft === 30 || secondsLeft === 10) setAnnounce(`${secondsLeft} soniya qoldi`);
  }, [secondsLeft]);

  const pick = useCallback(
    (choice: number) => {
      if (!question || pending || feedback || ending.current) return;
      setPending(true);
      setError(null);
      const req = gamesApi.speedAnswer(session.id, question.index, choice);
      inflight.current = req;
      req
        .then((res) => {
          deadline.current = performance.now() + res.session.remainingMs;
          setSession(res.session);
          if (!res.accepted || res.finished) {
            ending.current = true;
            onFinished(res.session);
            return;
          }
          setFeedback({ choice, correct: res.correct, points: res.points });
          setAnnounce(res.correct ? `To'g'ri! +${res.points}` : `Noto'g'ri${res.points < 0 ? `, ${res.points}` : ""}`);
          timers.current.push(
            window.setTimeout(() => {
              setFeedback(null);
              setQuestion(res.session.question);
              questionRef.current?.focus();
            }, FEEDBACK_MS),
          );
        })
        .catch((e) => {
          if (e instanceof ApiError && (e.status === 410 || e.code === "SESSION_NOT_ACTIVE")) {
            ending.current = true;
            onFailed(e.message);
            return;
          }
          if (e instanceof ApiError && e.code === "WRONG_QUESTION_INDEX") {
            // Out of sync (e.g. a double submit): reload the round's current state.
            gamesApi
              .speedGet(session.id)
              .then(({ session: s }) => {
                setSession(s);
                setQuestion(s.question);
              })
              .catch(() => undefined);
            return;
          }
          setError(errorMessage(e));
        })
        .finally(() => {
          inflight.current = null;
          setPending(false);
        });
    },
    [question, pending, feedback, session.id, onFinished, onFailed],
  );

  // 1-4 or A-D answer the question.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
      const k = e.key.toUpperCase();
      const idx = ["1", "2", "3", "4"].indexOf(k) >= 0 ? Number(k) - 1 : KEYS.indexOf(k);
      if (idx >= 0) {
        e.preventDefault();
        pick(idx);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pick]);

  const pct = (remaining / session.durationMs) * 100;
  const low = remaining <= 10_000;
  const multiplier = session.nextMultiplier;

  return (
    <section className="gm-speed" aria-labelledby="gm-speed-q">
      <div className={cx("gm-timer", low && "gm-timer--low")}>
        <div className="gm-timer__row">
          <span className="gm-timer__label">
            <Timer size={18} aria-hidden /> Qolgan vaqt
          </span>
          <span className="gm-timer__value tabular" aria-hidden>
            {secondsLeft}
          </span>
        </div>
        <div
          className="gm-timer__track"
          role="progressbar"
          aria-label="Qolgan vaqt (soniya)"
          aria-valuemin={0}
          aria-valuemax={Math.round(session.durationMs / 1000)}
          aria-valuenow={secondsLeft}
        >
          <div className="gm-timer__fill" style={{ width: `${pct}%` }} />
        </div>
      </div>

      <div className="gm-speed__bar">
        <Stat label="Ball" value={session.score} />
        <Stat label="To'g'ri" value={`${session.correctCount} / ${session.answered}`} tone="success" />
        <div className={cx("gm-streak", session.streak >= 3 && "gm-streak--hot")} aria-label={`Seriya ${session.streak}, keyingi javob ×${multiplier}`}>
          <Flame size={18} aria-hidden />
          <span className="tabular">{session.streak}</span>
          <span className="gm-streak__mult">×{multiplier}</span>
        </div>
      </div>

      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      {error && <Alert tone="danger">{error}</Alert>}

      {question ? (
        <Card className="gm-question">
          <p className="gm-question__topic subtle">{question.topicTitle}</p>
          <h1 id="gm-speed-q" ref={questionRef} tabIndex={-1} className="gm-question__text">
            {question.question}
          </h1>
          <div className="gm-options" role="group" aria-label="Javoblar">
            {question.options.map((opt, i) => {
              const state = feedback?.choice === i ? (feedback.correct ? "correct" : "wrong") : undefined;
              return (
                <button
                  key={i}
                  type="button"
                  className="gm-option"
                  data-state={state}
                  disabled={pending || Boolean(feedback)}
                  onClick={() => pick(i)}
                >
                  <span className="gm-option__key" aria-hidden>
                    {KEYS[i]}
                  </span>
                  <span className="gm-option__text">{opt}</span>
                  {state === "correct" && <Check size={18} aria-label="To'g'ri" className="gm-option__verdict" />}
                  {state === "wrong" && <X size={18} aria-label="Noto'g'ri" className="gm-option__verdict" />}
                </button>
              );
            })}
          </div>
          {feedback && (
            <span className={cx("gm-points", feedback.points > 0 ? "gm-points--up" : "gm-points--down")} aria-hidden>
              {feedback.points > 0 ? `+${feedback.points}` : feedback.points === 0 ? "0" : feedback.points}
            </span>
          )}
        </Card>
      ) : (
        <Card className="gm-question gm-question--done">
          <h1 id="gm-speed-q" className="gm-question__text">
            Vaqt tugadi! Natija hisoblanmoqda…
          </h1>
        </Card>
      )}
      <div className="gm-speed__foot">
        <span className="subtle">Klaviatura: 1–4 yoki A–D</span>
        <Button variant="ghost" size="sm" onClick={() => void end()} disabled={ending.current}>
          Raundni tugatish
        </Button>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ review */

function SpeedReview({ result }: { result: SpeedResult }) {
  if (result.review.length === 0) {
    return result.answered > 0 ? <Alert tone="success">Birorta ham xato yo'q — ajoyib!</Alert> : null;
  }
  return (
    <section className="gm-review" aria-labelledby="gm-review-title">
      <h3 id="gm-review-title" className="gm-review__title">
        Xatolar tahlili ({result.review.length})
      </h3>
      <ol className="gm-review__list">
        {result.review.map((item, i) => (
          <li key={i} className="gm-review__item">
            <p className="gm-review__topic subtle">{item.topicTitle}</p>
            <p className="gm-review__q">{item.question}</p>
            <p className="gm-review__ans gm-review__ans--wrong">
              <X size={16} aria-hidden />
              <span>
                <span className="sr-only">Sizning javobingiz: </span>
                {item.options[item.chosen]}
              </span>
            </p>
            {item.correctIndex !== null ? (
              <p className="gm-review__ans gm-review__ans--right">
                <Check size={16} aria-hidden />
                <span>
                  <span className="sr-only">To'g'ri javob: </span>
                  {item.options[item.correctIndex]}
                </span>
              </p>
            ) : (
              <p className="gm-review__ans gm-review__ans--locked">
                <Lock size={16} aria-hidden />
                <span>To'g'ri javob bu mavzu battle'idan o'tganingizdan keyin ochiladi.</span>
              </p>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
