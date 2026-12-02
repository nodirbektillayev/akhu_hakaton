import { useId, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, Coins, Crown, RotateCcw, Sparkles, Trophy } from "lucide-react";
import type { GameReward, GamesCourse } from "../../api/games";
import { fmtNum } from "../../api/games";
import { Badge, Button, cx } from "../ui";

/** "← O'yinlar" back link shown above each game. */
export function BackToHub() {
  return (
    <Link to="/games" className="gm-back">
      <ArrowLeft size={16} aria-hidden />
      O'yinlar
    </Link>
  );
}

/** Header of a game screen: icon tile, title, one-line rule, right-side slot. */
export function GameHeader({
  icon,
  tone,
  title,
  subtitle,
  aside,
}: {
  icon: ReactNode;
  tone: "memory" | "speed";
  title: string;
  subtitle: string;
  aside?: ReactNode;
}) {
  return (
    <header className="gm-head">
      <span className={cx("gm-icon", `gm-icon--${tone}`)} aria-hidden>
        {icon}
      </span>
      <div className="gm-head__text">
        <h1>{title}</h1>
        <p className="muted">{subtitle}</p>
      </div>
      {aside}
    </header>
  );
}

/**
 * The course a game is played on: ?course=<id> when it is one of `courses`, else the first
 * course where `ready` is true, else the first course.
 */
export function useGameCourse(courses: GamesCourse[], ready: (c: GamesCourse) => boolean) {
  const [params, setParams] = useSearchParams();
  const wanted = Number(params.get("course"));
  const course = courses.find((c) => c.id === wanted) ?? courses.find(ready) ?? courses[0] ?? null;
  const select = (id: number) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.set("course", String(id));
        return next;
      },
      { replace: true },
    );
  return { course, select };
}

export function CoursePicker({
  courses,
  value,
  onChange,
  disabled,
}: {
  courses: GamesCourse[];
  value: number | null;
  onChange: (id: number) => void;
  disabled?: boolean;
}) {
  const id = useId();
  if (courses.length < 2) return null;
  return (
    <div className="gm-picker">
      <label htmlFor={id} className="c-field__label">
        Kurs
      </label>
      <select
        id={id}
        className="c-input"
        value={value ?? ""}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
      >
        {courses.map((c) => (
          <option key={c.id} value={c.id}>
            {c.title}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Small "label / value" stat used in game headers and results. */
export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: "coin" | "streak" | "danger" | "success" }) {
  return (
    <div className={cx("gm-stat", tone && `gm-stat--${tone}`)}>
      <span className="gm-stat__label">{label}</span>
      <span className="gm-stat__value tabular">{value}</span>
    </div>
  );
}

/** Score, personal best and coins of a finished game + "Yana o'ynash". */
export function RewardPanel({
  title,
  reward,
  stats,
  onReplay,
  replaying,
  children,
}: {
  title: string;
  reward: GameReward;
  stats: Array<{ label: string; value: ReactNode; tone?: "coin" | "streak" | "danger" | "success" }>;
  onReplay: () => void;
  replaying?: boolean;
  children?: ReactNode;
}) {
  const capped = reward.coinsAwarded === 0 && reward.coinsLeftToday === 0 && reward.score >= 100;
  return (
    <section className="gm-result c-card" aria-labelledby="gm-result-title">
      <div className="gm-result__hero">
        <span className="gm-result__icon" aria-hidden>
          {reward.newBest ? <Crown size={28} /> : <Trophy size={28} />}
        </span>
        <h2 id="gm-result-title" className="gm-result__title">
          {title}
        </h2>
        <p className="gm-result__score tabular" aria-label={`${reward.score} ball`}>
          {fmtNum(reward.score)}
          <span className="gm-result__unit">ball</span>
        </p>
        <div className="gm-result__badges">
          {reward.newBest && (
            <Badge tone="primary" icon={<Sparkles size={14} aria-hidden />}>
              Yangi rekord!
            </Badge>
          )}
          {reward.coinsAwarded > 0 ? (
            <Badge tone="coin" size="lg" icon={<Coins size={16} aria-hidden />}>
              +{reward.coinsAwarded} coin
            </Badge>
          ) : (
            <Badge tone="neutral">{capped ? "Bugungi coin limiti tugadi" : "Bu safar coin yo'q"}</Badge>
          )}
        </div>
      </div>
      <div className="gm-result__stats">
        <Stat label="Shaxsiy rekord" value={fmtNum(reward.bestScore)} />
        {stats.map((s) => (
          <Stat key={s.label} {...s} />
        ))}
        <Stat label="Bugun qolgan coin" value={`${reward.coinsLeftToday} / ${reward.dailyCap}`} tone="coin" />
      </div>
      {children}
      <div className="gm-result__actions">
        <Button size="lg" icon={<RotateCcw size={18} aria-hidden />} onClick={onReplay} loading={replaying} autoFocus>
          Yana o'ynash
        </Button>
        <Link to="/games" className="c-btn c-btn--secondary c-btn--lg">
          Boshqa o'yinlar
        </Link>
      </div>
    </section>
  );
}
