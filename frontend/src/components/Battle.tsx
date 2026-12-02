// Bot battle shown under a lesson: locked until the video is watched, then
// difficulty pick → 5 timed questions vs a simulated bot → result + review.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Coins,
  Lock,
  Medal,
  RotateCcw,
  Swords,
  Timer,
  Trophy,
  X,
} from "lucide-react";
import { ApiError, errorMessage } from "../api/client";
import {
  BOT_PRESETS,
  FIRST_PASS_REWARD,
  ROUND_RESULT_MS,
  battleApi,
  detailNumber,
  mmss,
  type BattleOutcome,
  type BattleQuestion,
  type BattleResult,
  type BattleRound,
  type BattleState,
  type Difficulty,
  type TopicBattleInfo,
} from "../api/battle";
import { useUser } from "../state/auth";
import { useActivity } from "../state/activity";
import { scrollBehavior } from "../lib/motion";
import { Alert, Avatar, Badge, Button, ProgressBar, cx, useToast } from "./ui";
import "./Battle.css";

const LETTERS = ["A", "B", "C", "D"];
const OUTCOME_LABEL: Record<BattleOutcome, string> = { win: "G'alaba", lose: "Mag'lubiyat", draw: "Durang" };

/** Seconds left until `until` (epoch ms), ticking once per second. */
function useCountdown(until: number | null): number {
  const calc = () => (until ? Math.max(0, Math.ceil((until - Date.now()) / 1000)) : 0);
  const [left, setLeft] = useState(calc);
  useEffect(() => {
    setLeft(calc());
    if (!until) return;
    const t = window.setInterval(() => {
      const v = calc();
      setLeft(v);
      if (v <= 0) window.clearInterval(t);
    }, 1000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [until]);
  return left;
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/**
 * Estimated `performance.now()` at which the server started the clock for `q`.
 * The server times answers from `question_issued_at`, so the client countdown, the bot
 * chip and the auto-timeout must share that origin instead of the moment the question
 * happens to be rendered. `serverNow` is the midpoint of the request that returned `q`.
 * Without `q.elapsedMs` the question is assumed to have been issued while that request
 * was handled (true for start/answer), unless a better `fallback` origin is known.
 */
function questionOrigin(q: BattleQuestion | null, sentAt: number, receivedAt: number, fallback?: number): number {
  const serverNow = (sentAt + receivedAt) / 2;
  if (q && typeof q.elapsedMs === "number" && Number.isFinite(q.elapsedMs)) return serverNow - q.elapsedMs;
  return fallback ?? serverNow;
}

/* =========================================================================
   Arena: one active battle
   ========================================================================= */

function BotAvatar({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  return (
    <span className={cx("battle-bot-avatar", `battle-bot-avatar--${size}`)} aria-hidden>
      <Bot size={size === "lg" ? 26 : size === "sm" ? 16 : 20} />
    </span>
  );
}

function VsHeader({ battle }: { battle: BattleState }) {
  const user = useUser();
  const { user: us, bot: bs } = battle.score;
  const share = us + bs === 0 ? 50 : Math.round((us / (us + bs)) * 100);
  return (
    <div className="battle-vs">
      <div className="battle-vs__row">
        <div className="battle-vs__side">
          <Avatar name={user.displayName} id={user.id} size="lg" />
          <div className="battle-vs__who">
            <span className="battle-vs__name">Siz</span>
            <span className="battle-vs__score tabular">
              <span className="sr-only">ball: </span>
              {us}
            </span>
          </div>
        </div>
        <span className="battle-vs__mid" aria-hidden>
          VS
        </span>
        <div className="battle-vs__side battle-vs__side--bot">
          <div className="battle-vs__who">
            <span className="battle-vs__name">{battle.bot.name}</span>
            <span className="battle-vs__score tabular">
              <span className="sr-only">ball: </span>
              {bs}
            </span>
          </div>
          <BotAvatar size="lg" />
        </div>
      </div>
      <div className="battle-tug" aria-hidden>
        <div className="battle-tug__user" style={{ width: `${share}%` }} />
      </div>
    </div>
  );
}

function RoundResult({ round, botName }: { round: BattleRound; botName: string }) {
  const user = useUser();
  const row = (who: "user" | "bot") => {
    const correct = who === "user" ? round.userCorrect : round.botCorrect;
    const points = who === "user" ? round.userPoints : round.botPoints;
    const time = who === "user" ? round.userTimeMs : round.botTimeMs;
    const timedOut = who === "user" && round.userAnswer === null;
    return (
      <li className="battle-round__row" data-correct={correct}>
        {who === "user" ? <Avatar name={user.displayName} id={user.id} size="sm" /> : <BotAvatar size="sm" />}
        <span className="battle-round__name">{who === "user" ? "Siz" : botName}</span>
        <span className="battle-round__verdict">
          {correct ? <Check size={16} aria-hidden /> : <X size={16} aria-hidden />}
          {timedOut ? "Vaqt tugadi" : correct ? "To'g'ri" : "Noto'g'ri"}
        </span>
        <span className="battle-round__points tabular">+{points}</span>
        <span className="battle-round__time subtle tabular">{timedOut ? "—" : secs(time)}</span>
      </li>
    );
  };
  return (
    <ul className="battle-round" aria-label="Raund natijasi">
      {row("user")}
      {row("bot")}
    </ul>
  );
}

function BattleArena({
  initial,
  initialOrigin,
  onFinish,
  onAbort,
}: {
  initial: BattleState;
  /** performance.now() at which the server started the first question's clock. */
  initialOrigin: number;
  onFinish: (b: BattleState) => void;
  onAbort: (message: string) => void;
}) {
  const [battle, setBattle] = useState(initial);
  const [question, setQuestion] = useState<BattleQuestion | null>(initial.question);
  /** Client-side origin (performance.now()) of the server's clock for the current question. */
  const [shownAt, setShownAt] = useState(initialOrigin);
  const [now, setNow] = useState(() => performance.now());
  /** undefined = not answered yet; null = timed out. */
  const [chosen, setChosen] = useState<number | null | undefined>(undefined);
  const [round, setRound] = useState<BattleRound | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const [resyncing, setResyncing] = useState(false);
  const submitting = useRef(false);
  /** Clock origin for the question that follows the round result currently shown. */
  const nextOriginRef = useRef<number | null>(null);
  /** When the last answer request was sent (a lower bound for the server's handling time). */
  const lastSentAtRef = useRef<number | null>(null);
  const questionRef = useRef<HTMLHeadingElement>(null);
  const battleRef = useRef(battle);
  battleRef.current = battle;

  const limitMs = battle.timePerQuestionSec * 1000;
  const elapsed = now - shownAt;
  // The origin can lie slightly in the future when the server delays the next question's clock.
  const remainingMs = Math.min(limitMs, Math.max(0, limitMs - elapsed));
  const roundResultMs = battle.roundResultMs ?? ROUND_RESULT_MS;
  const answering = question !== null && chosen === undefined && round === null && !error;
  const botAnswered = question !== null && (round !== null || elapsed >= question.botAnswersAtMs);

  // Finished before it started (e.g. resumed a stale battle).
  useEffect(() => {
    if (!initial.question || initial.status !== "active") onFinish(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Announce + focus each new question.
  useEffect(() => {
    if (!question) return;
    setAnnounce(`Savol ${question.index + 1} / ${battleRef.current.totalQuestions}: ${question.question}`);
    questionRef.current?.focus({ preventScroll: true });
    questionRef.current?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
  }, [question]);

  // Ticker while the clock runs (also keeps ticking during the request so the bot chip can flip).
  useEffect(() => {
    if (!question || round || error) return;
    const t = window.setInterval(() => setNow(performance.now()), 100);
    return () => window.clearInterval(t);
  }, [question, round, error]);

  // The bot's answer is not announced mid-question (it would interrupt reading the options);
  // the round result below reports both answers in one polite message.

  const advance = useCallback(
    (b: BattleState) => {
      if (b.status !== "active" || !b.question) {
        onFinish(b);
        return;
      }
      const t = performance.now();
      setQuestion(b.question);
      setShownAt(nextOriginRef.current ?? t);
      nextOriginRef.current = null;
      setNow(t);
      setChosen(undefined);
      setRound(null);
    },
    [onFinish],
  );

  /** Re-reads the battle after an error and continues from the server's view. */
  const resync = useCallback(async () => {
    const q = question;
    setResyncing(true);
    try {
      const sentAt = performance.now();
      const { battle: b } = await battleApi.get(battleRef.current.id);
      const receivedAt = performance.now();
      setBattle(b);
      setError(null);
      const done = q ? b.rounds.find((r) => r.index === q.index) : undefined;
      if (done) {
        // The server recorded our answer and issued the next question while handling that
        // request, i.e. no earlier than when it was sent.
        nextOriginRef.current = questionOrigin(b.question, sentAt, receivedAt, lastSentAtRef.current ?? sentAt);
        setRound(done);
      } else if (b.status !== "active" || !b.question) {
        onFinish(b);
      } else if (q && b.question.index === q.index) {
        // Same question still open: the server deadline kept running, so keep the original
        // clock (the auto-timeout fires right away if the time is already up).
        if (typeof b.question.elapsedMs === "number") setShownAt(questionOrigin(b.question, sentAt, receivedAt));
        setQuestion(b.question);
        setChosen(undefined);
        setRound(null);
        setNow(performance.now());
      } else {
        nextOriginRef.current = questionOrigin(b.question, sentAt, receivedAt);
        advance(b);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setResyncing(false);
    }
  }, [question, advance, onFinish]);

  const submit = useCallback(
    async (answer: number | null) => {
      if (submitting.current || !question || chosen !== undefined || round) return;
      submitting.current = true;
      setChosen(answer);
      try {
        const sentAt = performance.now();
        lastSentAtRef.current = sentAt;
        const r = await battleApi.answer(battleRef.current.id, question.index, answer);
        // The server starts the next question's clock while handling this request.
        nextOriginRef.current = questionOrigin(r.battle.question, sentAt, performance.now());
        setBattle(r.battle);
        setRound(r.round);
        const rd = r.round;
        setAnnounce(
          `${rd.userAnswer === null ? "Vaqt tugadi" : rd.userCorrect ? "To'g'ri" : "Noto'g'ri"}, +${rd.userPoints} ball. ` +
            `${r.battle.bot.name}: ${rd.botCorrect ? "to'g'ri" : "noto'g'ri"}, +${rd.botPoints}. ` +
            `Hisob ${r.battle.score.user}:${r.battle.score.bot}.`,
        );
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) {
          onAbort("Battle topilmadi yoki muddati tugagan.");
        } else if (e instanceof ApiError && (e.status === 409 || e.status === 400)) {
          await resync();
        } else {
          setError(errorMessage(e));
        }
      } finally {
        submitting.current = false;
      }
    },
    [question, chosen, round, resync, onAbort],
  );

  // Auto-submit null on timeout.
  useEffect(() => {
    if (answering && remainingMs <= 0) void submit(null);
  }, [answering, remainingMs, submit]);

  // Show the round result briefly, then move on.
  useEffect(() => {
    if (!round) return;
    const t = window.setTimeout(() => advance(battleRef.current), roundResultMs);
    return () => window.clearTimeout(t);
  }, [round, advance, roundResultMs]);

  // Keyboard: 1–4 pick an option.
  useEffect(() => {
    if (!answering || !question) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      const k = Number(e.key);
      if (Number.isInteger(k) && k >= 1 && k <= Math.min(4, question.options.length)) {
        e.preventDefault();
        void submit(k - 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [answering, question, submit]);

  if (!question) return null;

  const timePct = (remainingMs / limitMs) * 100;
  const low = remainingMs <= 5000;

  return (
    <div className="battle-arena">
      <VsHeader battle={battle} />

      <div className="battle-qmeta">
        <span className="battle-qmeta__count tabular">
          Savol {question.index + 1}/{battle.totalQuestions}
        </span>
        <span
          className={cx("battle-bot-status", botAnswered && "battle-bot-status--done")}
          aria-hidden
        >
          <Bot size={14} />
          {botAnswered ? (
            "javob berdi"
          ) : (
            <>
              o'ylayapti
              <span className="battle-dots">
                <span>.</span>
                <span>.</span>
                <span>.</span>
              </span>
            </>
          )}
        </span>
      </div>

      <div className={cx("battle-timer", low && "battle-timer--low")}>
        <Timer size={14} aria-hidden />
        <div className="battle-timer__track" aria-hidden>
          <div className="battle-timer__fill" style={{ width: `${round ? 0 : timePct}%` }} />
        </div>
        {/* role="timer" is not live: screen readers read it on demand instead of every second. */}
        <span className="battle-timer__text tabular" role="timer" aria-live="off" aria-label="Qolgan vaqt">
          {Math.ceil(remainingMs / 1000)} s
        </span>
      </div>

      <h4 className="battle-question" ref={questionRef} tabIndex={-1}>
        {question.question}
      </h4>

      <div className="battle-options" role="group" aria-label="Javob variantlari (1–4 tugmalari)">
        {question.options.map((opt, i) => {
          const picked = chosen === i;
          const state = picked && round ? (round.userCorrect ? "correct" : "wrong") : picked ? "picked" : undefined;
          return (
            <button
              key={i}
              type="button"
              className="battle-option"
              data-state={state}
              disabled={!answering}
              aria-keyshortcuts={String(i + 1)}
              aria-pressed={picked}
              onClick={() => submit(i)}
            >
              <span className="battle-option__key" aria-hidden>
                {LETTERS[i] ?? i + 1}
              </span>
              <span className="battle-option__text">{opt}</span>
              {state === "correct" || state === "wrong" ? (
                <span className="battle-option__verdict">
                  {state === "correct" ? <Check size={16} aria-hidden /> : <X size={16} aria-hidden />}
                  <span className="sr-only">{state === "correct" ? "to'g'ri" : "noto'g'ri"}</span>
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

      {round && <RoundResult round={round} botName={battle.bot.name} />}

      {error && (
        <div className="battle-error">
          <Alert tone="danger">{error}</Alert>
          <Button variant="secondary" size="sm" icon={<RotateCcw size={14} aria-hidden />} loading={resyncing} onClick={resync}>
            Qayta urinish
          </Button>
        </div>
      )}

      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announce}
      </p>
      <p className="battle-kbd-hint subtle">Klaviatura: 1–4 tugmalari bilan javob bering.</p>
    </div>
  );
}

/* =========================================================================
   Result screen
   ========================================================================= */

function Confetti() {
  return (
    <div className="battle-confetti" aria-hidden>
      {Array.from({ length: 14 }, (_, i) => (
        <span key={i} />
      ))}
    </div>
  );
}

function ResultView({
  battle,
  result,
  retryLeft,
  nextTopicHref,
  onRetry,
}: {
  battle: BattleState;
  result: BattleResult;
  retryLeft: number;
  nextTopicHref: string | null;
  onRetry: () => void;
}) {
  const heroRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    heroRef.current?.focus({ preventScroll: true });
    heroRef.current?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
  }, []);
  const Icon = result.outcome === "win" ? Trophy : result.outcome === "draw" ? Medal : Bot;
  const title =
    result.outcome === "win" ? "G'alaba!" : result.outcome === "draw" ? "Durang!" : `${battle.bot.name} yutdi`;

  return (
    <div className="battle-result">
      <div
        className={`battle-hero battle-hero--${result.outcome}`}
        ref={heroRef}
        tabIndex={-1}
        role="status"
        aria-live="polite"
      >
        {result.outcome === "win" && <Confetti />}
        <span className="battle-hero__icon" aria-hidden>
          <Icon size={36} />
        </span>
        <h4 className="battle-hero__title">{title}</h4>
        <p className="battle-hero__score tabular">
          <span className="sr-only">Hisob: </span>
          Siz {battle.score.user} : {battle.score.bot} {battle.bot.name}
        </p>
        <div className="battle-hero__badges">
          {result.topicCompleted && (
            <Badge tone="success" icon={<CheckCircle2 size={12} aria-hidden />}>
              Dars yakunlandi
            </Badge>
          )}
          {!result.topicCompleted && result.passed && (
            <Badge tone="success" icon={<Check size={12} aria-hidden />}>
              O'tdingiz
            </Badge>
          )}
        </div>
      </div>

      <dl className="battle-stats">
        <div className="battle-stat">
          <dt>To'g'ri javoblar</dt>
          <dd className="tabular">
            {result.correctCount}/{result.total}
          </dd>
        </div>
        <div className="battle-stat battle-stat--coin">
          <dt>Coin</dt>
          <dd className="tabular">
            <Coins size={18} aria-hidden />+{result.coinsAwarded}
          </dd>
        </div>
        <div className="battle-stat battle-stat--wide">
          <dt>Kurs progressi</dt>
          <dd>
            <ProgressBar value={result.courseProgressPercent} label="Kurs progressi" tone="success" />
            <span className="tabular">{result.courseProgressPercent}%</span>
          </dd>
        </div>
      </dl>

      {result.review ? (
        <section className="battle-review" aria-labelledby="battle-review-title">
          <h4 id="battle-review-title">Javoblar tahlili</h4>
          <ol className="battle-review__list">
            {result.review.map((r, i) => {
              const ok = r.chosen === r.correctIndex;
              return (
                <li key={i} className="battle-review__item" data-correct={ok}>
                  <p className="battle-review__q">
                    <span className="battle-review__mark" aria-hidden>
                      {ok ? <Check size={14} /> : <X size={14} />}
                    </span>
                    <span>
                      {i + 1}. {r.question}
                      <span className="sr-only">{ok ? " — to'g'ri" : " — noto'g'ri"}</span>
                    </span>
                  </p>
                  <ul className="battle-review__opts">
                    {r.options.map((o, j) => {
                      const isCorrect = j === r.correctIndex;
                      const isChosen = j === r.chosen;
                      if (!isCorrect && !isChosen) return null;
                      return (
                        <li key={j} data-kind={isCorrect ? "correct" : "wrong"}>
                          <span className="battle-review__label">{isCorrect ? (isChosen ? "Sizning va to'g'ri javob" : "To'g'ri javob") : "Sizning javobingiz"}:</span>{" "}
                          {LETTERS[j]}. {o}
                        </li>
                      );
                    })}
                    {r.chosen === null && <li data-kind="wrong">Siz javob bermadingiz (vaqt tugadi)</li>}
                  </ul>
                  {r.explanation && <p className="battle-review__exp">{r.explanation}</p>}
                </li>
              );
            })}
          </ol>
        </section>
      ) : (
        <Alert tone="info">Javoblarni ko'rish uchun kamida 3/5 to'g'ri javob bering.</Alert>
      )}

      <div className="battle-actions">
        <Button
          variant={result.outcome === "win" && nextTopicHref ? "secondary" : "primary"}
          icon={<RotateCcw size={16} aria-hidden />}
          disabled={retryLeft > 0}
          onClick={onRetry}
        >
          {retryLeft > 0 ? (
            <span className="tabular">Qayta battle · {mmss(retryLeft)}</span>
          ) : (
            "Qayta battle"
          )}
        </Button>
        {nextTopicHref && (
          <Link
            to={nextTopicHref}
            className={cx("c-btn", result.outcome === "win" ? "c-btn--primary" : "c-btn--secondary")}
          >
            Keyingi dars <ArrowRight size={16} aria-hidden />
          </Link>
        )}
      </div>
    </div>
  );
}

/* =========================================================================
   Setup (difficulty picker) + container
   ========================================================================= */

type Phase =
  | { kind: "setup" }
  | { kind: "playing"; battle: BattleState; origin: number }
  | { kind: "finished"; battle: BattleState; result: BattleResult };

export function Battle({
  topicId,
  unlocked,
  info,
  topicCompleted,
  nextTopicHref,
  onFinished,
}: {
  topicId: number;
  unlocked: boolean;
  info: TopicBattleInfo;
  topicCompleted: boolean;
  nextTopicHref: string | null;
  onFinished?: (result: BattleResult) => void;
}) {
  const toast = useToast();
  const { refresh } = useActivity();
  const headingId = useId();
  const [phase, setPhase] = useState<Phase>({ kind: "setup" });
  const [difficulty, setDifficulty] = useState<Difficulty>("easy");
  const [starting, setStarting] = useState(false);
  const [message, setMessage] = useState<{ tone: "warning" | "danger" | "info"; text: string } | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null);
  const cooldownLeft = useCountdown(cooldownUntil);

  const start = async () => {
    setStarting(true);
    setMessage(null);
    try {
      const sentAt = performance.now();
      const { battle } = await battleApi.start(topicId, difficulty);
      setPhase({ kind: "playing", battle, origin: questionOrigin(battle.question, sentAt, performance.now()) });
    } catch (e) {
      if (e instanceof ApiError && e.code === "BATTLE_COOLDOWN") {
        const s = detailNumber(e, "retryAfterSeconds") ?? 30;
        setCooldownUntil(Date.now() + s * 1000);
        setMessage({ tone: "warning", text: "Biroz dam oling — keyingi battle tez orada ochiladi." });
      } else if (e instanceof ApiError && e.code === "VIDEO_NOT_WATCHED") {
        setMessage({ tone: "warning", text: "Avval videoni oxirigacha ko'ring — keyin Battle ochiladi." });
      } else {
        setMessage({ tone: "danger", text: errorMessage(e) });
      }
    } finally {
      setStarting(false);
    }
  };

  const finish = useCallback(
    (b: BattleState) => {
      if (!b.result) {
        setPhase({ kind: "setup" });
        setMessage({ tone: "info", text: "Battle yakunlandi. Yangisini boshlashingiz mumkin." });
        return;
      }
      const result = b.result;
      setPhase({ kind: "finished", battle: b, result });
      if (result.retryAfterSeconds && result.retryAfterSeconds > 0) {
        setCooldownUntil(Date.now() + result.retryAfterSeconds * 1000);
      }
      if (result.coinsAwarded > 0) {
        toast({
          tone: "coin",
          title: `+${result.coinsAwarded} coin!`,
          body: result.topicCompleted ? "Dars yakunlandi. Zo'r natija!" : `${OUTCOME_LABEL[result.outcome]} uchun mukofot.`,
        });
      }
      void refresh();
      onFinished?.(result);
    },
    [toast, refresh, onFinished],
  );

  const abort = useCallback((text: string) => {
    setPhase({ kind: "setup" });
    setMessage({ tone: "danger", text });
  }, []);

  if (!unlocked) {
    return (
      <section className="c-card battle battle--locked" aria-labelledby={headingId}>
        <span className="battle-lock" aria-hidden>
          <Lock size={24} />
        </span>
        <div>
          <h3 id={headingId} className="battle-title">
            Battle
          </h3>
          <p className="muted">Videoni oxirigacha ko'ring — keyin Battle ochiladi.</p>
        </div>
      </section>
    );
  }

  return (
    <section className="c-card battle" aria-labelledby={headingId}>
      <div className="battle-head">
        <span className="battle-head__icon" aria-hidden>
          <Swords size={20} />
        </span>
        <div className="battle-head__text">
          <h3 id={headingId} className="battle-title">
            Battle
          </h3>
          <p className="subtle">5 ta savol · har biriga 20 soniya · tez va to'g'ri javob ko'proq ball beradi</p>
        </div>
        {info.wins > 0 && (
          <Badge tone="coin" icon={<Trophy size={12} aria-hidden />}>
            <span className="tabular">{info.wins}</span> g'alaba
          </Badge>
        )}
      </div>

      {phase.kind === "playing" && <BattleArena initial={phase.battle} initialOrigin={phase.origin} onFinish={finish} onAbort={abort} />}

      {phase.kind === "finished" && (
        <ResultView
          battle={phase.battle}
          result={phase.result}
          retryLeft={cooldownLeft}
          nextTopicHref={nextTopicHref}
          onRetry={() => {
            setMessage(null);
            setPhase({ kind: "setup" });
          }}
        />
      )}

      {phase.kind === "setup" && (
        <div className="battle-setup">
          <fieldset className="battle-levels">
            <legend className="battle-levels__legend">Raqibni tanlang</legend>
            {BOT_PRESETS.map((p) => (
              <label key={p.value} className="battle-level">
                <input
                  type="radio"
                  name={`battle-difficulty-${topicId}`}
                  value={p.value}
                  checked={difficulty === p.value}
                  onChange={() => setDifficulty(p.value)}
                  className="sr-only"
                />
                <BotAvatar />
                <span className="battle-level__text">
                  <span className="battle-level__name">{p.name}</span>
                  <span className="battle-level__blurb subtle">{p.blurb}</span>
                </span>
                <span className="battle-level__reward">
                  <Coins size={12} aria-hidden />+{p.reward}
                  <span className="sr-only"> coin g'alaba uchun</span>
                </span>
              </label>
            ))}
          </fieldset>

          <p className="battle-reward-hint subtle">
            <Coins size={14} aria-hidden /> G'alaba uchun coin (har bir daraja uchun bir marta)
            {!topicCompleted && <> · darsni birinchi marta o'tsangiz yana +{FIRST_PASS_REWARD} coin</>}
          </p>

          <div aria-live="polite">
            {message && (
              <Alert tone={message.tone}>
                {message.text}
                {cooldownLeft > 0 && (
                  <>
                    {" "}
                    <span className="tabular">({mmss(cooldownLeft)})</span>
                  </>
                )}
              </Alert>
            )}
          </div>

          <Button
            size="lg"
            block
            loading={starting}
            disabled={cooldownLeft > 0}
            onClick={start}
            icon={<Swords size={18} aria-hidden />}
            className="battle-start"
          >
            {cooldownLeft > 0 ? <span className="tabular">Kuting · {mmss(cooldownLeft)}</span> : "Battle'ni boshlash"}
          </Button>
          <Link to={`/duel?topic=${topicId}`} className="c-btn c-btn--secondary c-btn--block">
            <Swords size={16} aria-hidden /> Odam bilan duel
          </Link>
        </div>
      )}
    </section>
  );
}
