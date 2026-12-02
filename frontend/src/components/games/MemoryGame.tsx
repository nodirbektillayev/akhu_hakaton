import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Brain, Check, Clock, Play, Sparkles, X } from "lucide-react";
import { ApiError, errorMessage } from "../../api/client";
import { clock, gamesApi, type GamesSummary, type MemoryCard, type MemorySession } from "../../api/games";
import { useActivity } from "../../state/activity";
import { Alert, Button, Card, EmptyState, ProgressBar, useToast, cx } from "../ui";
import { BackToHub, CoursePicker, GameHeader, RewardPanel, Stat, useGameCourse } from "./shared";

/** How long a non-matching pair stays face up. */
const MISMATCH_MS = 1000;

type Phase = { kind: "intro" } | { kind: "playing"; session: MemorySession } | { kind: "finished"; session: MemorySession };

export function MemoryGame({ summary, onChanged }: { summary: GamesSummary; onChanged: () => void }) {
  const { course, select } = useGameCourse(summary.courses, (c) => c.memoryReady);
  const [phase, setPhase] = useState<Phase>({ kind: "intro" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const { refresh } = useActivity();
  const activeId = summary.games.memory.activeSessionId;

  const begin = useCallback(
    async (resumeId?: number) => {
      if (!course && !resumeId) return;
      setBusy(true);
      setError(null);
      try {
        const { session } = resumeId ? await gamesApi.memoryGet(resumeId) : await gamesApi.memoryStart(course!.id);
        if (session.status === "active") setPhase({ kind: "playing", session });
        else {
          setPhase({ kind: "intro" });
          onChanged();
        }
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setBusy(false);
      }
    },
    [course, onChanged],
  );

  const finished = useCallback(
    (session: MemorySession) => {
      setPhase({ kind: "finished", session });
      const r = session.result;
      if (r && r.coinsAwarded > 0) {
        toast({ tone: "coin", title: `+${r.coinsAwarded} coin!`, body: "Xotira o'yini uchun mukofot." });
        void refresh();
      }
      onChanged();
    },
    [toast, refresh, onChanged],
  );

  const expired = useCallback(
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
        <MemoryBoard key={phase.session.id} initial={phase.session} onFinished={finished} onExpired={expired} />
      </div>
    );
  }

  if (phase.kind === "finished" && phase.session.result) {
    const r = phase.session.result;
    return (
      <div className="gm-page">
        <BackToHub />
        <RewardPanel
          title={r.mistakes === 0 ? "Mukammal xotira!" : "Barcha juftlar topildi!"}
          reward={r}
          stats={[
            { label: "Vaqt", value: clock(r.timeMs) },
            { label: "Xatolar", value: r.mistakes, tone: r.mistakes === 0 ? "success" : "danger" },
          ]}
          onReplay={() => void begin()}
          replaying={busy}
        />
      </div>
    );
  }

  const ready = Boolean(course?.memoryReady);
  return (
    <div className="gm-page">
      <BackToHub />
      <GameHeader
        icon={<Brain size={24} />}
        tone="memory"
        title="Xotira"
        subtitle="Atamani uning ta'rifi bilan juftlang. Tez va xatosiz o'ynasangiz — ko'proq ball."
      />
      {error && <Alert tone="danger">{error}</Alert>}
      {summary.courses.length === 0 ? (
        <EmptyState
          icon={<Brain size={28} />}
          title="Avval kursga yoziling"
          action={
            <Link to="/courses" className="c-btn c-btn--primary">
              Kurslarga o'tish
            </Link>
          }
        >
          Xotira o'yini siz ochgan mavzulardagi atamalardan tuziladi.
        </EmptyState>
      ) : (
        <Card className="gm-intro">
          <ul className="gm-rules">
            <li>
              <Sparkles size={16} aria-hidden /> 6 ta atama va 6 ta ta'rif — kartalar aralashtirilgan.
            </li>
            <li>
              <Check size={16} aria-hidden /> Ikki kartani oching: atama va unga mos ta'rif bo'lsa, juft topildi.
            </li>
            <li>
              <X size={16} aria-hidden /> Har bir xato −40 ball, 20 soniyadan keyin har soniya −3 ball.
            </li>
            <li>
              <Clock size={16} aria-hidden /> Har 100 ball = 1 coin (kuniga {summary.coins.cap} tagacha).
            </li>
          </ul>
          <CoursePicker courses={summary.courses} value={course?.id ?? null} onChange={select} disabled={busy} />
          {course && !course.memoryAvailable && (
            <Alert tone="info">Bu kurs uchun Xotira o'yini hozircha mavjud emas.</Alert>
          )}
          {course && course.memoryAvailable && !ready && (
            <Alert tone="info">
              Avval kursdagi mavzulardan birini oching — o'yin ochilgan mavzular atamalaridan tuziladi.{" "}
              <Link to={`/courses/${course.id}`}>Kursga o'tish</Link>
            </Alert>
          )}
          <div className="gm-intro__actions">
            <Button size="lg" icon={<Play size={18} aria-hidden />} onClick={() => void begin()} loading={busy} disabled={!ready}>
              Boshlash
            </Button>
            {activeId && (
              <Button size="lg" variant="secondary" onClick={() => void begin(activeId)} disabled={busy}>
                Davom ettirish
              </Button>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ board */

function MemoryBoard({
  initial,
  onFinished,
  onExpired,
}: {
  initial: MemorySession;
  onFinished: (s: MemorySession) => void;
  onExpired: (message: string) => void;
}) {
  const [session, setSession] = useState(initial);
  const [open, setOpen] = useState<string[]>([]);
  const [wrong, setWrong] = useState<[string, string] | null>(null);
  const [pending, setPending] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [error, setError] = useState<string | null>(null);
  const timers = useRef<number[]>([]);

  // Timer anchored to the server's elapsed time when the view was received.
  const anchor = useRef({ elapsed: initial.elapsedMs, at: performance.now() });
  const [elapsed, setElapsed] = useState(initial.elapsedMs);
  useEffect(() => {
    const t = window.setInterval(() => setElapsed(anchor.current.elapsed + performance.now() - anchor.current.at), 250);
    return () => window.clearInterval(t);
  }, []);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const matched = useMemo(() => new Set(session.matched.flat()), [session.matched]);
  /** card id -> 1-based number of its found pair (shown on both cards of the pair). */
  const pairNo = useMemo(
    () => new Map(session.matched.flatMap(([a, b], i) => [[a, i + 1] as const, [b, i + 1] as const])),
    [session.matched],
  );
  const found = session.matched.length;

  const flip = useCallback(
    async (a: string, b: string) => {
      setPending(true);
      setError(null);
      try {
        const res = await gamesApi.memoryFlip(session.id, a, b);
        anchor.current = { elapsed: res.session.elapsedMs, at: performance.now() };
        setSession(res.session);
        if (res.match) {
          setOpen([]);
          setAnnounce(
            res.finished ? "Oxirgi juft topildi! O'yin tugadi." : `Juft topildi! ${res.session.matched.length} / ${res.session.pairs}`,
          );
          if (res.finished) timers.current.push(window.setTimeout(() => onFinished(res.session), 700));
        } else {
          setWrong([a, b]);
          setAnnounce("Juft emas. Kartalar yopiladi.");
          timers.current.push(
            window.setTimeout(() => {
              setWrong(null);
              setOpen([]);
            }, MISMATCH_MS),
          );
        }
      } catch (e) {
        if (e instanceof ApiError && e.status === 410) return onExpired(e.message);
        if (e instanceof ApiError && e.code === "SESSION_NOT_ACTIVE") return onExpired(e.message);
        setError(errorMessage(e));
        setOpen([]);
      } finally {
        setPending(false);
      }
    },
    [session.id, onFinished, onExpired],
  );

  const onCard = (card: MemoryCard) => {
    if (pending || wrong || matched.has(card.id) || open.includes(card.id)) return;
    if (open.length === 0) {
      setOpen([card.id]);
      setAnnounce(`${card.kind === "term" ? "Atama" : "Ta'rif"}: ${card.text}`);
      return;
    }
    const first = open[0];
    setOpen([first, card.id]);
    void flip(first, card.id);
  };

  // Esc closes a single open card.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open.length === 1 && !pending) setOpen([]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, pending]);

  return (
    <section className="gm-board" aria-labelledby="gm-board-title">
      <div className="gm-board__bar">
        <h1 id="gm-board-title" className="gm-board__title">
          <Brain size={20} aria-hidden /> Xotira
        </h1>
        <div className="gm-board__stats">
          <Stat label="Vaqt" value={<span aria-hidden>{clock(elapsed)}</span>} />
          <Stat label="Juftlar" value={`${found} / ${session.pairs}`} tone="success" />
          <Stat label="Xatolar" value={session.mistakes} tone={session.mistakes > 0 ? "danger" : undefined} />
        </div>
      </div>
      <ProgressBar value={(found / session.pairs) * 100} tone="success" size="sm" label="Topilgan juftlar" />
      {error && <Alert tone="danger">{error}</Alert>}
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      <ul className="gm-grid" data-count={session.cards.length}>
        {session.cards.map((card, i) => {
          const isMatched = matched.has(card.id);
          const isOpen = open.includes(card.id);
          const isWrong = Boolean(wrong?.includes(card.id));
          const state = isMatched ? "matched" : isWrong ? "wrong" : isOpen ? "open" : "hidden";
          const kindLabel = card.kind === "term" ? "Atama" : "Ta'rif";
          const label =
            state === "hidden"
              ? `${i + 1}-karta, yopiq ${kindLabel.toLowerCase()}`
              : `${state === "matched" ? `${pairNo.get(card.id)}-juft. ` : ""}${kindLabel}: ${card.text}`;
          return (
            <li key={card.id}>
              <button
                type="button"
                className={cx("gm-card", `gm-card--${card.kind}`)}
                data-state={state}
                aria-label={label}
                aria-pressed={isOpen || isMatched}
                aria-disabled={isMatched || pending || undefined}
                onClick={() => onCard(card)}
              >
                <span className="gm-card__inner" aria-hidden>
                  <span className="gm-card__face gm-card__back">
                    <Brain size={22} />
                    <span className="gm-card__kind">{kindLabel}</span>
                  </span>
                  <span className="gm-card__face gm-card__front">
                    <span className="gm-card__kind">
                      {isMatched ? <Check size={12} /> : isWrong ? <X size={12} /> : null}
                      {kindLabel}
                      {isMatched && <span className="gm-card__pair">{pairNo.get(card.id)}</span>}
                    </span>
                    {/* The face is only rendered once the card is open. */}
                    {state !== "hidden" && <span className="gm-card__text">{card.text}</span>}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="subtle gm-board__hint">Kartani tanlash uchun bosing yoki Enter/Space. Esc — ochiq kartani yopish.</p>
    </section>
  );
}
