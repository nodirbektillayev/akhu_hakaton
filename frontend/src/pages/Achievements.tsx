import { Link } from "react-router-dom";
import { formatUzDate } from "../lib/date";
import {
  Award,
  BookOpenCheck,
  CheckCircle2,
  Coins,
  Crown,
  Flame,
  Gem,
  GraduationCap,
  Lock,
  Medal,
  MessageCircle,
  RefreshCw,
  Sunrise,
  Swords,
  Target,
  Trophy,
  type LucideIcon,
} from "lucide-react";
import { TIER_LABELS, type Achievement, type AchievementTier, type AchievementsResponse } from "../api/achievements";
import { useApi } from "../api/useApi";
import { Alert, Badge, Button, Card, EmptyState, ProgressBar, Skeleton, cx } from "../components/ui";
import "./achievements.css";

const ICONS: Record<string, LucideIcon> = {
  Award,
  BookOpenCheck,
  Crown,
  Flame,
  Gem,
  GraduationCap,
  Medal,
  MessageCircle,
  Sunrise,
  Swords,
  Target,
  Trophy,
};

const TIER_ORDER: AchievementTier[] = ["bronze", "silver", "gold", "platinum", "diamond"];

const fmtDate = (iso: string) => formatUzDate(iso);

function AchievementCard({ a }: { a: Achievement }) {
  const Icon = ICONS[a.icon] ?? Award;
  const p = a.progress;
  const pct = p && p.target > 0 ? (p.current / p.target) * 100 : 0;
  return (
    <Card
      as="article"
      className={cx("ach-card", `c-rank c-rank--${a.tier}`, a.unlocked ? "ach-card--unlocked" : "ach-card--locked")}
      aria-labelledby={`ach-${a.code}`}
    >
      <div className="ach-card__top">
        <span className="ach-card__icon" aria-hidden>
          <Icon size={24} />
          {!a.unlocked && (
            <span className="ach-card__lock">
              <Lock size={12} />
            </span>
          )}
        </span>
        <div className="ach-card__text">
          <h3 id={`ach-${a.code}`} className="ach-card__title">
            {a.title}
          </h3>
          <p className="ach-card__desc">{a.description}</p>
        </div>
      </div>

      <div className="ach-card__foot">
        {a.unlocked ? (
          <>
            <span className="ach-card__status">
              <CheckCircle2 size={14} aria-hidden />
              {a.unlockedAt ? (
                <span>
                  Ochildi: <time dateTime={a.unlockedAt}>{fmtDate(a.unlockedAt)}</time>
                </span>
              ) : (
                <span>Ochildi</span>
              )}
            </span>
            <Badge tone="coin" icon={<Coins size={12} aria-hidden />}>
              +{a.reward} coin
            </Badge>
          </>
        ) : (
          <>
            {p ? (
              <div className="ach-card__progress">
                <ProgressBar value={pct} size="sm" tone="rank" label={`${a.title}: progress`} />
                <span className="ach-card__progress-text tabular">
                  {p.current.toLocaleString("uz-UZ")} / {p.target.toLocaleString("uz-UZ")}
                </span>
              </div>
            ) : (
              <span className="ach-card__status ach-card__status--locked">
                <Lock size={14} aria-hidden />
                Qulflangan
              </span>
            )}
            <span className="ach-card__reward tabular">
              <Coins size={12} aria-hidden />+{a.reward}
              <span className="sr-only"> coin mukofot</span>
            </span>
          </>
        )}
      </div>
    </Card>
  );
}

function PageSkeleton() {
  return (
    <div className="ach" aria-busy="true">
      <Skeleton width={180} height={32} />
      <Skeleton height={96} radius={16} />
      <div className="ach-grid">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} height={150} radius={16} />
        ))}
      </div>
    </div>
  );
}

/** Nothing unlocked yet: point at the achievement that is closest to done. */
function FirstGoal({ achievements }: { achievements: Achievement[] }) {
  const ratio = (a: Achievement) => (a.progress && a.progress.target > 0 ? a.progress.current / a.progress.target : 0);
  const next = [...achievements].sort((a, b) => ratio(b) - ratio(a) || a.reward - b.reward)[0];
  if (!next) return null;
  return (
    <Card className="ach-first">
      <EmptyState
        icon={<Target size={24} />}
        title="Hali yutuq ochilmagan — birinchisi yaqin!"
        action={
          <Link to="/courses" className="c-btn c-btn--primary">
            Darsni boshlash
          </Link>
        }
      >
        Eng yaqin maqsad: <strong>{next.title}</strong> — {next.description}
        {next.progress && next.progress.target > 1 && (
          <span className="tabular">
            {" "}
            ({next.progress.current}/{next.progress.target})
          </span>
        )}
      </EmptyState>
    </Card>
  );
}

export default function AchievementsPage() {
  const { data, error, loading, reload } = useApi<AchievementsResponse>("/achievements");

  if (!data) {
    if (error && !loading) {
      return (
        <div className="ach">
          <h1>Yutuqlar</h1>
          <div className="ach-error">
            <Alert tone="danger">Yutuqlarni yuklab bo'lmadi: {error.message}</Alert>
            <Button variant="secondary" size="sm" icon={<RefreshCw size={14} aria-hidden />} onClick={reload}>
              Qayta urinish
            </Button>
          </div>
        </div>
      );
    }
    return <PageSkeleton />;
  }

  const { achievements, unlockedCount, total } = data;
  const earned = achievements.filter((a) => a.unlocked).reduce((s, a) => s + a.reward, 0);
  const pct = total > 0 ? (unlockedCount / total) * 100 : 0;
  const groups = TIER_ORDER.map((tier) => ({ tier, items: achievements.filter((a) => a.tier === tier) })).filter(
    (g) => g.items.length > 0,
  );

  return (
    <div className="ach">
      <header className="ach-head">
        <h1>Yutuqlar</h1>
        <p className="muted">O'qing, battlelarda g'alaba qozoning va streakni saqlang — har bir yutuq coin olib keladi.</p>
      </header>

      {error && (
        <div className="ach-error">
          <Alert tone="warning">Yangilab bo'lmadi: {error.message}</Alert>
          <Button variant="secondary" size="sm" icon={<RefreshCw size={14} aria-hidden />} onClick={reload}>
            Qayta urinish
          </Button>
        </div>
      )}

      <Card className="ach-summary">
        <div className="ach-summary__icon" aria-hidden>
          <Trophy size={28} />
        </div>
        <div className="ach-summary__main">
          <div className="ach-summary__line">
            <span className="ach-summary__value tabular">
              {unlockedCount} / {total}
            </span>
            <span className="muted">yutuq ochildi</span>
          </div>
          <ProgressBar value={pct} label="Ochilgan yutuqlar" size="lg" />
        </div>
        <Badge tone="coin" size="lg" icon={<Coins size={16} aria-hidden />} title="Yutuqlardan olingan coinlar">
          <span className="tabular">+{earned.toLocaleString("uz-UZ")}</span>
          <span className="sr-only"> coin yutuqlardan</span>
        </Badge>
      </Card>

      {unlockedCount === 0 && total > 0 && <FirstGoal achievements={achievements} />}

      {groups.length === 0 ? (
        <EmptyState icon={<Award size={28} />} title="Yutuqlar hali yo'q">
          Tez orada yangi yutuqlar qo'shiladi.
        </EmptyState>
      ) : (
        groups.map((g) => {
          const done = g.items.filter((a) => a.unlocked).length;
          return (
            <section key={g.tier} className="ach-group" aria-labelledby={`tier-${g.tier}`}>
              <h2 id={`tier-${g.tier}`} className={cx("ach-group__title", `c-rank c-rank--${g.tier}`)}>
                {g.tier === "platinum" || g.tier === "diamond" ? (
                  <Gem size={18} aria-hidden className="ach-group__gem" />
                ) : (
                  <Medal size={18} aria-hidden className="ach-group__gem" />
                )}
                {TIER_LABELS[g.tier]}
                <span className="ach-group__count tabular">
                  {done}/{g.items.length}
                </span>
              </h2>
              <div className="ach-grid">
                {g.items.map((a) => (
                  <AchievementCard key={a.code} a={a} />
                ))}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}
