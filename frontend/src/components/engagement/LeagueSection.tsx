import { CalendarClock, Coins, Crown, Medal, RefreshCw, Shield, Trophy } from "lucide-react";
import type { League, LeagueEntry } from "../../api/engagement";
import { formatUzDate } from "../../lib/date";
import { Alert, Button, Card, EmptyState, Skeleton, cx } from "../ui";
import { FramedAvatar, SectionTitle, fmtNum } from "./shared";

const dayLabel = (day: string) => formatUzDate(`${day}T12:00:00`, false);

function daysLeftLabel(n: number) {
  if (n <= 1) return "Oxirgi kun";
  return `${n} kun qoldi`;
}

function PositionMark({ position }: { position: number }) {
  if (position <= 3) {
    return (
      <span className={cx("eng-pos", `eng-pos--${position}`)} aria-label={`${position}-o'rin`}>
        {position === 1 ? <Crown size={14} aria-hidden /> : <Medal size={14} aria-hidden />}
      </span>
    );
  }
  return (
    <span className="eng-pos tabular" aria-label={`${position}-o'rin`}>
      {position}
    </span>
  );
}

function Row({ e, zoneEnd }: { e: LeagueEntry; zoneEnd: boolean }) {
  return (
    <li
      className={cx("eng-lrow", e.zone && `eng-lrow--${e.zone}`, e.isMe && "eng-lrow--me", zoneEnd && "eng-lrow--zone-end")}
      aria-current={e.isMe || undefined}
    >
      <PositionMark position={e.position} />
      <FramedAvatar name={e.displayName} id={e.userId} frame={e.frame} size="sm" />
      <span className="eng-lrow__name">
        <span className="eng-lrow__display">{e.displayName}</span>
        {e.isMe && <span className="eng-lrow__you">siz</span>}
      </span>
      <span className="eng-lrow__coins tabular">
        <Coins size={14} aria-hidden />
        {fmtNum(e.coins)}
        <span className="sr-only"> coin</span>
      </span>
    </li>
  );
}

export function LeagueSection({
  league,
  error,
  loading,
  onReload,
}: {
  league: League | null;
  error: string | null;
  loading: boolean;
  onReload: () => void;
}) {
  return (
    <section className="eng-section" aria-labelledby="eng-league-title">
      <SectionTitle
        id="eng-league-title"
        icon={<Trophy size={18} />}
        action={
          league && (
            <span className="eng-days" title={`Hafta: ${dayLabel(league.week.start)} – ${dayLabel(league.week.end)}`}>
              <CalendarClock size={14} aria-hidden />
              {daysLeftLabel(league.week.daysLeft)}
            </span>
          )
        }
      >
        Haftalik liga
      </SectionTitle>

      {!league ? (
        error && !loading ? (
          <Card>
            <div className="eng-error">
              <Alert tone="danger">Ligani yuklab bo'lmadi: {error}</Alert>
              <Button variant="secondary" size="sm" icon={<RefreshCw size={14} aria-hidden />} onClick={onReload}>
                Qayta urinish
              </Button>
            </div>
          </Card>
        ) : (
          <Skeleton height={320} radius={16} />
        )
      ) : (
        <Card className="eng-league">
          <div className={cx("eng-me", league.me.zone && `eng-me--${league.me.zone}`)}>
            <div>
              <div className="eng-me__label">Sizning o'rningiz</div>
              <div className="eng-me__value tabular">{league.me.position ? `#${league.me.position}` : "—"}</div>
            </div>
            <div>
              <div className="eng-me__label">Shu hafta</div>
              <div className="eng-me__value tabular">
                <Coins size={18} aria-hidden className="eng-coin-icon" /> {fmtNum(league.me.coins)}
              </div>
            </div>
            <p className="eng-me__hint">
              {league.me.position === null
                ? "Coin ishlab, ligaga qo'shiling!"
                : league.me.zone === "podium"
                  ? "Sovrinli o'rindasiz — hafta oxirigacha ushlab turing!"
                  : league.me.zone === "promotion"
                    ? `Ko'tarilish zonasidasiz. Top ${league.zones.podium} ga oz qoldi!`
                    : `Top ${league.zones.promotion} ga kirish uchun ko'proq o'rganing.`}
            </p>
          </div>

          <p className="eng-legend">
            <span className="eng-legend__item eng-legend__item--podium">Top {league.zones.podium}: nishon</span>
            <span className="eng-legend__item eng-legend__item--promotion">Top {league.zones.promotion}: ko'tarilish zonasi</span>
          </p>

          {league.entries.length === 0 ? (
            <EmptyState icon={<Trophy size={24} />} title="Bu hafta hali hech kim coin ishlamadi">
              Birinchi bo'ling: vazifani bajaring yoki video ko'ring.
            </EmptyState>
          ) : (
            <ol className="eng-lboard" aria-label="Haftalik liga jadvali">
              {league.entries.map((e, i) => {
                const next = league.entries[i + 1];
                return <Row key={e.userId} e={e} zoneEnd={e.zone === "promotion" && next !== undefined && next.zone === null} />;
              })}
            </ol>
          )}
          {league.me.position !== null && !league.entries.some((e) => e.isMe) && (
            <p className="eng-note">Siz {league.me.position}-o'rindasiz.</p>
          )}

          <div className="eng-badges">
            <h3>
              <Shield size={16} aria-hidden /> Liga nishonlari
            </h3>
            {league.badges.length === 0 ? (
              <p className="eng-note">Haftani top {league.zones.podium} ichida yakunlang va nishon oling.</p>
            ) : (
              <ul className="eng-badge-list">
                {league.badges.map((b) => (
                  <li key={b.week} className={cx("eng-badge", `eng-badge--${b.position}`)}>
                    {b.position === 1 ? <Crown size={14} aria-hidden /> : <Medal size={14} aria-hidden />}
                    {b.position}-o'rin · {dayLabel(b.week)}
                  </li>
                ))}
              </ul>
            )}
            {league.lastWeek.position !== null && (
              <p className="eng-note">
                O'tgan hafta: {league.lastWeek.position}-o'rin, {fmtNum(league.lastWeek.coins)} coin.
              </p>
            )}
          </div>
        </Card>
      )}
    </section>
  );
}
