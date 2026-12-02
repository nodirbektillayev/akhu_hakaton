import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, BookOpen, CheckCircle2, Coins, Flame, PlayCircle, RefreshCw, TrendingUp, Trophy } from "lucide-react";
import type { CourseDetail, Dashboard, LeaderboardEntry, WeeklyStats } from "../api/types";
import { useApi } from "../api/useApi";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ProgressBar,
  ProgressRing,
  RankBadge,
  Skeleton,
  StatTile,
  cx,
} from "../components/ui";
import { useUser } from "../state/auth";
import { formatClock, useActivity } from "../state/activity";
import { OnboardingCard, OnboardingLink, useOnboarding } from "../components/onboarding/Onboarding";
import { DailyQuestsCard } from "../components/engagement/DailyQuestsCard";
import "./dashboard.css";

/* ------------------------------------------------------------------ dates */

const WEEKDAY_SHORT = ["Ya", "Du", "Se", "Ch", "Pa", "Ju", "Sh"];
const WEEKDAY_LONG = ["Yakshanba", "Dushanba", "Seshanba", "Chorshanba", "Payshanba", "Juma", "Shanba"];
const MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];

/** "2026-12-01" as a calendar date (UTC math so the user's timezone never shifts the day). */
function parseDay(key: string) {
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  return { weekday: date.getUTCDay(), day: date.getUTCDate(), month: date.getUTCMonth() };
}
const shortDay = (key: string) => WEEKDAY_SHORT[parseDay(key).weekday];
function longDay(key: string) {
  const p = parseDay(key);
  return `${WEEKDAY_LONG[p.weekday]}, ${p.day}-${MONTHS[p.month]}`;
}

const fmt = (n: number) => Math.round(n).toLocaleString("uz-UZ");

/* ------------------------------------------------------------------ page */

export default function DashboardPage() {
  const { data, error, loading, reload } = useApi<Dashboard>("/dashboard");

  if (!data) {
    if (error && !loading) {
      return (
        <div className="dash-error">
          <Alert tone="danger">
            <strong>Bosh sahifani yuklab bo'lmadi.</strong> {error.message}
          </Alert>
          <Button variant="secondary" icon={<RefreshCw size={16} aria-hidden />} onClick={reload}>
            Qayta urinish
          </Button>
        </div>
      );
    }
    return <DashboardSkeleton />;
  }
  return <DashboardView data={data} reloadError={error?.message ?? null} reload={reload} reloading={loading} />;
}

function DashboardView({
  data,
  reloadError,
  reload,
  reloading,
}: {
  data: Dashboard;
  reloadError: string | null;
  reload: () => void;
  reloading: boolean;
}) {
  const user = useUser(); // live coins/rank (patched by heartbeats)
  const activity = useActivity(); // live ticking timer

  // Merge the dashboard snapshot with live activity numbers; the live values only ever grow.
  const goalSeconds = data.streak.goalSeconds || activity.goalSeconds;
  const todaySeconds = Math.max(data.streak.todaySeconds, activity.todaySeconds);
  const goalReached = data.streak.goalReached || activity.goalReached || todaySeconds >= goalSeconds;
  const streakCurrent = Math.max(data.streak.current, activity.streak.current);
  const streakLongest = Math.max(data.streak.longest, activity.streak.longest, streakCurrent);

  const weekly = useMemo<WeeklyStats>(() => {
    const days = data.weeklyStats.days.map((d, i, arr) =>
      i === arr.length - 1 ? { ...d, activeSeconds: Math.max(d.activeSeconds, todaySeconds) } : d,
    );
    return { ...data.weeklyStats, days };
  }, [data.weeklyStats, todaySeconds]);

  const onboarding = useOnboarding(user.id, data.enrolledCourses.length > 0);
  const onboardingLinkRef = useRef<HTMLButtonElement>(null);
  const dismissOnboarding = () => {
    onboarding.dismiss();
    // Keep keyboard users in place: the guide's close button disappears, its reopen link takes focus.
    window.setTimeout(() => onboardingLinkRef.current?.focus(), 0);
  };

  const remaining = Math.max(0, goalSeconds - todaySeconds);
  const subline = goalReached
    ? `Bugungi maqsad bajarildi! ${streakCurrent} kunlik streak — ertaga ham qaytib keling.`
    : streakCurrent > 0
      ? `Streakni saqlab qolish uchun yana ${formatClock(remaining)} o'rganing.`
      : `Bugun ${Math.round(goalSeconds / 60)} daqiqa o'rganib, yangi streak boshlang.`;

  return (
    <div className="dash">
      {reloadError && (
        <div className="dash-span">
          <Alert tone="danger">
            Ma'lumotlarni yangilab bo'lmadi: {reloadError}{" "}
            <Button variant="ghost" size="sm" loading={reloading} onClick={reload}>
              Qayta urinish
            </Button>
          </Alert>
        </div>
      )}

      <div className="dash-main">
        <header className="dash-greeting">
          <h1>Salom, {user.displayName} 👋</h1>
          <p className={cx("dash-greeting__sub", goalReached && "dash-greeting__sub--done")}>
            {goalReached && <CheckCircle2 size={16} aria-hidden />}
            {subline}
          </p>
          {!onboarding.open && (
            <OnboardingLink ref={onboardingLinkRef} onClick={onboarding.show} />
          )}
        </header>

        {onboarding.open && (
          <OnboardingCard
            goalMinutes={Math.round(goalSeconds / 60)}
            hasEnrollments={data.enrolledCourses.length > 0}
            focusOnMount={onboarding.requested}
            onDismiss={dismissOnboarding}
          />
        )}

        <ContinueCard courses={data.enrolledCourses} />
        <DailyQuestsCard />

        <section className="dash-stats" aria-label="Ko'rsatkichlar">
          <StatTile
            icon={<Flame size={24} />}
            tone="streak"
            label="Streak"
            value={`${streakCurrent} kun`}
            meta={`Eng uzun: ${streakLongest} kun`}
          />
          <StatTile
            icon={<Coins size={24} />}
            tone="coin"
            label="Coinlar"
            value={fmt(user.coins)}
            meta={weekly.totals.coinsEarned > 0 ? `Bu hafta +${fmt(weekly.totals.coinsEarned)}` : "Bu hafta hali yo'q"}
          />
          <StatTile icon={<Trophy size={24} />} tone="rank" rank={user.rank.key} label="Rang" value={<RankBadge rank={user.rank} size="lg" />}>
            <div className="dash-rank">
              <ProgressBar
                tone="rank"
                size="sm"
                value={user.rank.progressPercent}
                label={user.rank.next ? `${user.rank.next.name} rangigacha progress` : "Eng yuqori rang"}
              />
              <span className="c-stat__meta">
                {user.rank.next ? `${user.rank.next.name}gacha ${fmt(user.rank.next.coinsNeeded)} coin qoldi` : "Eng yuqori rang!"}
              </span>
            </div>
          </StatTile>
          <GoalTile todaySeconds={todaySeconds} goalSeconds={goalSeconds} reached={goalReached} active={activity.active} />
        </section>

        <MyCourses courses={data.enrolledCourses} />
        <TopFive top={data.leaderboard.top} me={data.leaderboard.me} myId={user.id} />
      </div>

      <aside className="dash-side" aria-label="Haftalik statistika">
        <WeeklyCard weekly={weekly} goalSeconds={goalSeconds} />
      </aside>
    </div>
  );
}

/* ------------------------------------------------------------------ continue learning */

/** "Davom ettirish" hero: the next unfinished lesson of the most recent unfinished course. */
function ContinueCard({ courses }: { courses: Dashboard["enrolledCourses"] }) {
  const course = courses.find((c) => c.progressPercent < 100) ?? null;
  const { data } = useApi<CourseDetail>(course ? `/courses/${course.id}` : null);
  if (!course) return null;
  const next = data?.topics.find((t) => !t.completed) ?? data?.topics[0] ?? null;
  const href = next ? `/courses/${course.id}/topics/${next.id}` : `/courses/${course.id}`;
  return (
    <Card pad={false} className="dash-continue">
      <Link to={href} className="dash-continue__media" aria-hidden tabIndex={-1}>
        {course.coverUrl ? <img src={course.coverUrl} alt="" loading="lazy" /> : <span className="dash-continue__ph" />}
        <span className="dash-continue__play">
          <PlayCircle size={40} />
        </span>
      </Link>
      <div className="dash-continue__body">
        <span className="dash-continue__eyebrow">Davom ettirish</span>
        <h2 className="dash-continue__title">{next ? next.title : course.title}</h2>
        <p className="muted dash-continue__meta">
          {course.title}
          {next && ` · ${next.position}-dars`}
          {next && next.durationSec > 0 && ` · ${Math.round(next.durationSec / 60)} daq`}
        </p>
        <div className="dash-continue__progress">
          <ProgressBar value={course.progressPercent} label="Kurs progressi" size="sm" />
          <span className="tabular muted">
            {course.completedTopics}/{course.topicCount} · {course.progressPercent}%
          </span>
        </div>
        <Link to={href} className="c-btn c-btn--primary dash-continue__cta">
          <PlayCircle size={18} aria-hidden /> {course.completedTopics === 0 ? "Boshlash" : "Davom etish"}
        </Link>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ tiles */

function GoalTile({ todaySeconds, goalSeconds, reached, active }: { todaySeconds: number; goalSeconds: number; reached: boolean; active: boolean }) {
  const pct = goalSeconds > 0 ? Math.min(100, (todaySeconds / goalSeconds) * 100) : 0;
  return (
    <Card pad={false}>
      <div className="c-stat c-stat--streak">
        <ProgressRing value={pct} size={56} stroke={6} color={reached ? "var(--color-success)" : "var(--color-streak)"} label="Bugungi maqsad">
          {reached ? (
            <CheckCircle2 size={20} className="dash-goal__check" aria-hidden />
          ) : (
            <span className="dash-goal__pct tabular">{Math.floor(pct)}%</span>
          )}
        </ProgressRing>
        <div className="dash-goal__body">
          <div className="c-stat__label">Bugungi maqsad</div>
          <div className="c-stat__value dash-goal__value">
            {formatClock(Math.min(todaySeconds, goalSeconds))}
            <span className="dash-goal__of"> / {formatClock(goalSeconds)}</span>
          </div>
          <div className="c-stat__meta">{reached ? "Bajarildi ✓" : active ? "Vaqt hisoblanmoqda" : "Pauza: faol emassiz"}</div>
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ courses */

function MyCourses({ courses }: { courses: Dashboard["enrolledCourses"] }) {
  return (
    <Card>
      <CardHeader
        title="Mening kurslarim"
        icon={<BookOpen size={18} aria-hidden />}
        action={
          courses.length > 0 ? (
            <Link to="/courses" className="dash-link">
              Barcha kurslar
            </Link>
          ) : undefined
        }
      />
      {courses.length === 0 ? (
        <EmptyState
          icon={<BookOpen size={24} />}
          title="Hali kursga yozilmagansiz"
          action={
            <Link to="/courses" className="c-btn c-btn--primary">
              Kurslarni ko'rish
            </Link>
          }
        >
          Kurs tanlang va birinchi darsdan boshlang.
        </EmptyState>
      ) : (
        <ul className="dash-courses">
          {courses.map((c) => {
            const done = c.progressPercent >= 100;
            return (
              <li key={c.id} className="dash-course">
                <div className="dash-course__cover" aria-hidden>
                  {c.coverUrl ? <img src={c.coverUrl} alt="" loading="lazy" /> : <BookOpen size={20} />}
                </div>
                <div className="dash-course__body">
                  <div className="dash-course__top">
                    <h3 className="dash-course__title">{c.title}</h3>
                    {done ? (
                      <Badge tone="success">Tugallandi</Badge>
                    ) : (
                      <span className="dash-course__pct tabular">{Math.round(c.progressPercent)}%</span>
                    )}
                  </div>
                  <ProgressBar value={c.progressPercent} tone={done ? "success" : "primary"} size="sm" label={`${c.title}: progress`} />
                  <div className="dash-course__meta subtle">
                    {c.completedTopics} / {c.topicCount} mavzu
                  </div>
                </div>
                <Link to={`/courses/${c.id}`} className="c-btn c-btn--soft c-btn--sm dash-course__cta" aria-label={`${c.title}: davom etish`}>
                  {done ? "Ko'rish" : "Davom etish"}
                  <ArrowRight size={14} aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ leaderboard */

function TopFive({ top, me, myId }: { top: LeaderboardEntry[]; me: Dashboard["leaderboard"]["me"]; myId: number }) {
  const inTop = top.some((e) => e.userId === myId);
  return (
    <Card>
      <CardHeader
        title="Reyting"
        icon={<Trophy size={18} aria-hidden />}
        action={
          <Link to="/leaderboard" className="dash-link">
            Hammasi <ArrowRight size={14} aria-hidden />
          </Link>
        }
      />
      {top.length === 0 ? (
        <EmptyState
          icon={<Trophy size={24} />}
          title="Reyting hali bo'sh"
          action={
            <Link to="/courses" className="c-btn c-btn--soft c-btn--sm">
              Kurslarni ko'rish
            </Link>
          }
        >
          Dars ko'ring va Battle'da g'olib bo'ling — birinchi coinlar sizni shu yerga olib chiqadi.
        </EmptyState>
      ) : (
        <>
          <ol className="dash-board">
            {top.map((e) => {
              const mine = e.userId === myId;
              return (
                <li key={e.userId} className={cx("dash-board__row", mine && "dash-board__row--me")} aria-current={mine ? "true" : undefined}>
                  <span className={cx("dash-board__pos tabular", e.position <= 3 && `dash-board__pos--${e.position}`)}>{e.position}</span>
                  <Avatar name={e.displayName} id={e.userId} size="sm" />
                  <span className="dash-board__name">
                    {e.displayName}
                    {mine && <span className="dash-board__you"> (siz)</span>}
                  </span>
                  <span className="dash-board__rank">
                    <RankBadge rank={e.rank} />
                  </span>
                  <span className="dash-board__coins tabular">
                    <Coins size={14} aria-hidden className="dash-coin-icon" />
                    {fmt(e.coins)}
                    <span className="sr-only"> coin</span>
                  </span>
                </li>
              );
            })}
          </ol>
          {!inTop && me.position > 0 && (
            <div className="dash-board__me">
              <span>
                Siz: <strong className="tabular">#{me.position}</strong>
              </span>
              <span className="dash-board__coins tabular">
                <Coins size={14} aria-hidden className="dash-coin-icon" />
                {fmt(me.coins)}
                <span className="sr-only"> coin</span>
              </span>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ weekly */

function GrowthBadge({ value }: { value: number | null }) {
  if (value === null) {
    return (
      <Badge title="O'tgan haftada ma'lumot yo'q">
        —<span className="sr-only">o'tgan hafta bilan solishtirib bo'lmaydi</span>
      </Badge>
    );
  }
  if (value === 0) return <Badge title="O'tgan haftaga nisbatan">0%</Badge>;
  const up = value > 0;
  return (
    <Badge tone={up ? "success" : "danger"} title="O'tgan haftaga nisbatan">
      <span aria-hidden>{up ? "▲" : "▼"}</span>
      <span className="sr-only">{up ? "o'sish" : "pasayish"}</span>
      <span className="tabular">{Math.abs(value)}%</span>
    </Badge>
  );
}

function WeeklyCard({ weekly, goalSeconds }: { weekly: WeeklyStats; goalSeconds: number }) {
  const hasAny = weekly.days.some((d) => d.activeSeconds > 0 || d.coinsEarned > 0);
  const totalMin = Math.round(weekly.days.reduce((s, d) => s + d.activeSeconds, 0) / 60);
  const totalCoins = weekly.days.reduce((s, d) => s + d.coinsEarned, 0);
  return (
    <Card className="dash-weekly">
      <CardHeader title="Haftalik o'sish" icon={<TrendingUp size={18} aria-hidden />} />
      <StreakStrip days={weekly.days} goalSeconds={goalSeconds} />
      {!hasAny ? (
        <EmptyState icon={<TrendingUp size={24} />} title="Bu hafta hali faollik yo'q">
          Dars ko'ring yoki Battle o'ynang — statistika shu yerda paydo bo'ladi.
        </EmptyState>
      ) : (
        <div className="dash-charts">
          <BarChart
            title="Faol daqiqalar"
            total={`${fmt(totalMin)} daq`}
            growth={weekly.growthPercent.activeSeconds}
            days={weekly.days}
            metric="minutes"
            goal={goalSeconds / 60}
          />
          <BarChart
            title="Coinlar"
            total={`${fmt(totalCoins)} coin`}
            growth={weekly.growthPercent.coinsEarned}
            days={weekly.days}
            metric="coins"
          />
        </div>
      )}
    </Card>
  );
}

function StreakStrip({ days, goalSeconds }: { days: WeeklyStats["days"]; goalSeconds: number }) {
  const lastIdx = days.length - 1;
  return (
    <div className="dash-strip">
      <h3 className="dash-chart__title">So'nggi 7 kun</h3>
      <ol className="dash-strip__days">
        {days.map((d, i) => {
          const hit = d.activeSeconds >= goalSeconds;
          const today = i === lastIdx;
          return (
            <li
              key={d.day}
              className={cx("dash-strip__day", hit && "dash-strip__day--hit", today && "dash-strip__day--today")}
              aria-label={`${longDay(d.day)}${today ? " (bugun)" : ""}: ${hit ? "maqsad bajarildi" : "maqsad bajarilmadi"}`}
            >
              <span className="dash-strip__dot" aria-hidden>
                {hit ? <Flame size={16} /> : null}
              </span>
              <span className="dash-strip__label" aria-hidden>
                {shortDay(d.day)}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/* ------------------------------------------------------------------ bar chart (inline SVG) */

const CH = { height: 148, top: 22, bottom: 22, left: 34, right: 8, barMax: 24, radius: 4 };

/** Round the axis max up to a clean 1/2/5 × 10^n step so ticks read as round numbers. */
function niceMax(v: number): number {
  if (v <= 0) return 1;
  const step = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * step >= v) return m * step;
  return 10 * step;
}

/** Column with 4px rounded top corners and a square base on the baseline. */
function barPath(x: number, y: number, w: number, h: number, r: number) {
  if (h <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  const b = y + h;
  return `M${x},${b}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${b}Z`;
}

function useWidth<T extends HTMLElement>(fallback: number) {
  const ref = useRef<T>(null);
  const [w, setW] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth || fallback);
    const ro = new ResizeObserver(([entry]) => setW(Math.max(200, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [fallback]);
  return [ref, w] as const;
}

function BarChart({
  title,
  total,
  growth,
  days,
  metric,
  goal,
}: {
  title: string;
  total: string;
  growth: number | null;
  days: WeeklyStats["days"];
  metric: "minutes" | "coins";
  goal?: number;
}) {
  const titleId = useId();
  const [wrapRef, width] = useWidth<HTMLDivElement>(320);
  const [hover, setHover] = useState<number | null>(null);

  const values = days.map((d) => (metric === "minutes" ? d.activeSeconds / 60 : d.coinsEarned));
  const dataMax = Math.max(...values, 0);
  const yMax = niceMax(Math.max(dataMax, goal ?? 0, metric === "coins" ? 2 : 1));
  const ticks = Number.isInteger(yMax / 2) ? [0, yMax / 2, yMax] : [0, yMax];

  const plotW = width - CH.left - CH.right;
  const plotH = CH.height - CH.top - CH.bottom;
  const slot = plotW / days.length;
  const barW = Math.max(4, Math.min(CH.barMax, slot * 0.56, slot - 2));
  const y = (v: number) => CH.top + plotH - (v / yMax) * plotH;
  const baseline = CH.top + plotH;
  const todayIdx = days.length - 1;
  const maxIdx = dataMax > 0 ? values.indexOf(dataMax) : -1;

  const unit = metric === "minutes" ? "daq" : "coin";

  // Put the goal label on whichever end has no bar top near the line (avoids label collisions).
  const nearGoal = (i: number) => goal !== undefined && i >= 0 && i < values.length && Math.abs(y(values[i]) - y(goal)) < 18;
  const goalLabelLeft = nearGoal(todayIdx) || nearGoal(todayIdx - 1);

  const hovered = hover !== null ? days[hover] : null;
  const tipLeft = hover !== null ? Math.min(Math.max(CH.left + slot * hover + slot / 2, 88), width - 88) : 0;
  const tipTop = hover !== null ? Math.min(y(values[hover]), baseline) : 0;

  return (
    <figure className="dash-chart" aria-labelledby={titleId}>
      <figcaption className="dash-chart__head">
        <h3 id={titleId} className="dash-chart__title">
          <span className={cx("dash-chart__key", `dash-chart__key--${metric}`)} aria-hidden />
          {title}
        </h3>
        <div className="dash-chart__summary">
          <span className="dash-chart__total tabular">{total}</span>
          <GrowthBadge value={growth} />
        </div>
      </figcaption>

      <div ref={wrapRef} className="dash-chart__plot" onPointerLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${width} ${CH.height}`} width="100%" height={CH.height} role="group" aria-label={`${title}, oxirgi 7 kun`}>
          {/* grid + y ticks */}
          {ticks.map((t) => (
            <g key={t} aria-hidden>
              <line className="dash-chart__grid" x1={CH.left} x2={width - CH.right} y1={y(t)} y2={y(t)} />
              <text className="dash-chart__axis" x={CH.left - 6} y={y(t)} dy="0.32em" textAnchor="end">
                {fmt(t)}
              </text>
            </g>
          ))}

          {/* bars */}
          {values.map((v, i) => {
            const x = CH.left + slot * i + (slot - barW) / 2;
            const h = baseline - y(v);
            return (
              <path
                key={days[i].day}
                aria-hidden
                className={cx(
                  "dash-chart__bar",
                  `dash-chart__bar--${metric}`,
                  i === todayIdx && "dash-chart__bar--today",
                  hover === i && "dash-chart__bar--hover",
                )}
                style={{ animationDelay: `${i * 30}ms` }}
                d={barPath(x, y(v), barW, h, CH.radius)}
              />
            );
          })}

          {/* goal reference line */}
          {goal !== undefined && goal > 0 && (
            <g aria-hidden>
              <line className="dash-chart__goal" x1={CH.left} x2={width - CH.right} y1={y(goal)} y2={y(goal)} />
              <text
                className="dash-chart__goal-label"
                x={goalLabelLeft ? CH.left + 4 : width - CH.right}
                y={y(goal) - 4}
                textAnchor={goalLabelLeft ? "start" : "end"}
              >
                Maqsad {fmt(goal)}
              </text>
            </g>
          )}

          {/* selective direct labels: today + max */}
          {values.map((v, i) =>
            (i === todayIdx || i === maxIdx) && v > 0 ? (
              <text
                key={`l-${days[i].day}`}
                aria-hidden
                className={cx("dash-chart__value", i === todayIdx && "dash-chart__value--today")}
                x={CH.left + slot * i + slot / 2}
                y={y(v) - 6}
                textAnchor="middle"
              >
                {fmt(v)}
              </text>
            ) : null,
          )}

          {/* x axis labels */}
          {days.map((d, i) => (
            <text
              key={`x-${d.day}`}
              aria-hidden
              className={cx("dash-chart__axis", i === todayIdx && "dash-chart__axis--today")}
              x={CH.left + slot * i + slot / 2}
              y={CH.height - 6}
              textAnchor="middle"
            >
              {shortDay(d.day)}
            </text>
          ))}

          {/* hit targets: whole slot, taller than the bar */}
          {days.map((d, i) => (
            <rect
              key={`h-${d.day}`}
              className="dash-chart__hit"
              x={CH.left + slot * i}
              y={0}
              width={slot}
              height={CH.height}
              tabIndex={0}
              role="img"
              aria-label={`${longDay(d.day)}: ${fmt(d.activeSeconds / 60)} daqiqa, ${fmt(d.coinsEarned)} coin`}
              onPointerEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover((h) => (h === i ? null : h))}
            />
          ))}
        </svg>

        {hovered && hover !== null && (
          <div className="dash-tip" style={{ left: tipLeft, top: tipTop }} aria-hidden>
            <div className="dash-tip__day">
              {longDay(hovered.day)}
              {hover === todayIdx ? " · bugun" : ""}
            </div>
            <div className="dash-tip__row">
              <span className="dash-chart__key dash-chart__key--minutes" />
              <strong className="tabular">{fmt(hovered.activeSeconds / 60)}</strong> daqiqa
            </div>
            <div className="dash-tip__row">
              <span className="dash-chart__key dash-chart__key--coins" />
              <strong className="tabular">{fmt(hovered.coinsEarned)}</strong> coin
            </div>
          </div>
        )}
      </div>

      <table className="sr-only">
        <caption>{title} — oxirgi 7 kun</caption>
        <thead>
          <tr>
            <th scope="col">Kun</th>
            <th scope="col">{metric === "minutes" ? "Faol daqiqalar" : "Coinlar"}</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d, i) => (
            <tr key={d.day}>
              <th scope="row">{longDay(d.day)}</th>
              <td>
                {fmt(values[i])} {unit}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/* ------------------------------------------------------------------ skeleton */

function DashboardSkeleton() {
  return (
    <div className="dash" aria-busy="true" aria-label="Yuklanmoqda">
      <div className="dash-main">
        <div className="dash-greeting">
          <Skeleton width="55%" height={32} />
          <Skeleton width="75%" height={16} />
        </div>
        <div className="dash-stats">
          {[0, 1, 2, 3].map((i) => (
            <Card key={i} pad={false}>
              <div className="c-stat">
                <Skeleton width={48} height={48} radius={12} />
                <div className="dash-skel-lines">
                  <Skeleton width="50%" height={12} />
                  <Skeleton width="70%" height={24} />
                </div>
              </div>
            </Card>
          ))}
        </div>
        {[0, 1].map((k) => (
          <Card key={k}>
            <Skeleton width="40%" height={20} />
            <div className="dash-skel-list">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} height={48} />
              ))}
            </div>
          </Card>
        ))}
      </div>
      <div className="dash-side">
        <Card>
          <Skeleton width="50%" height={20} />
          <div className="dash-skel-list">
            <Skeleton height={44} />
            <Skeleton height={160} />
            <Skeleton height={160} />
          </div>
        </Card>
      </div>
    </div>
  );
}
