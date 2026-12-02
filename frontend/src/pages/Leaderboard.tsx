import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Coins, Crown, RefreshCw, Swords, Trophy } from "lucide-react";
import type { Leaderboard, LeaderboardEntry, RankDef, RankInfo } from "../api/types";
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
  RankBadge,
  RankIcon,
  Skeleton,
  cx,
} from "../components/ui";
import { useUser } from "../state/auth";
import { scrollBehavior } from "../lib/motion";
import "./leaderboard.css";

const fmt = (n: number) => Math.round(n).toLocaleString("uz-UZ");

function CoinAmount({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cx("lb-coins tabular", className)}>
      <Coins size={14} aria-hidden className="lb-coins__icon" />
      {fmt(value)}
      <span className="sr-only"> coin</span>
    </span>
  );
}

function ErrorBlock({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="lb-error">
      <Alert tone="danger">{message}</Alert>
      <Button variant="secondary" size="sm" icon={<RefreshCw size={14} aria-hidden />} onClick={onRetry}>
        Qayta urinish
      </Button>
    </div>
  );
}

export default function LeaderboardPage() {
  const board = useApi<Leaderboard>("/leaderboard?limit=50");
  const ranks = useApi<{ ranks: RankDef[] }>("/ranks");
  const user = useUser();

  return (
    <div className="lb">
      <header className="lb-head">
        <div>
          <h1>Reyting</h1>
          <p className="muted">Eng faol o'quvchilar. Har kuni o'rganing, coin yig'ing va yuqoriga ko'tariling.</p>
        </div>
        {board.data && board.data.me.position > 0 && (
          <Badge tone="primary" size="lg" icon={<Trophy size={16} aria-hidden />}>
            Siz: #{board.data.me.position}
          </Badge>
        )}
      </header>

      <div className="lb-layout">
        <div className="lb-main">
          {board.data ? (
            <>
              {board.error && <ErrorBlock message={`Yangilab bo'lmadi: ${board.error.message}`} onRetry={board.reload} />}
              <BoardView data={board.data} myId={user.id} myName={user.displayName} />
            </>
          ) : board.error && !board.loading ? (
            <Card>
              <ErrorBlock message={`Reytingni yuklab bo'lmadi: ${board.error.message}`} onRetry={board.reload} />
            </Card>
          ) : (
            <BoardSkeleton />
          )}
        </div>

        <aside className="lb-side" aria-label="Ranglar">
          <RanksCard
            ranks={ranks.data?.ranks ?? null}
            loading={ranks.loading && !ranks.data}
            error={ranks.error && !ranks.data ? ranks.error.message : null}
            onRetry={ranks.reload}
            myRank={user.rank}
            myCoins={user.coins}
          />
        </aside>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ board */

function BoardView({ data, myId, myName }: { data: Leaderboard; myId: number; myName: string }) {
  const meRef = useRef<HTMLElement | null>(null);
  const [meVisible, setMeVisible] = useState(false);
  const inList = data.entries.some((e) => e.userId === myId);

  useEffect(() => {
    const el = meRef.current;
    if (!el) {
      setMeVisible(false);
      return;
    }
    const io = new IntersectionObserver(([entry]) => setMeVisible(entry.isIntersecting), { threshold: 0.6 });
    io.observe(el);
    return () => io.disconnect();
  }, [data, myId]);

  if (data.entries.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={<Trophy size={24} />}
          title="Reyting hali bo'sh"
          action={
            <Link to="/courses" className="c-btn c-btn--primary">
              Kurslarni ko'rish
            </Link>
          }
        >
          Dars ko'ring va Battle o'ynang — birinchi coinlar sizni shu yerga olib chiqadi.
        </EmptyState>
      </Card>
    );
  }

  const podium = data.entries.slice(0, 3);
  const rest = data.entries.slice(3);
  const setMeRef = (mine: boolean) => (el: HTMLElement | null) => {
    if (mine) meRef.current = el;
  };
  const scrollToMe = () => {
    const el = meRef.current;
    if (!el) return;
    el.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
    el.focus({ preventScroll: true });
  };

  return (
    <>
      <Podium entries={podium} myId={myId} setMeRef={setMeRef} />

      {data.entries.length === 1 && inList && (
        <Card className="lb-alone">
          <EmptyState
            icon={<Swords size={24} />}
            title="Hozircha reytingda faqat siz bor"
            action={
              <Link to="/courses" className="c-btn c-btn--soft c-btn--sm">
                Kurslarga o'tish
              </Link>
            }
          >
            Boshqa o'quvchilar coin yig'ishi bilan shu yerda paydo bo'ladi. Ungacha o'rnini mustahkamlang: har bir
            Battle g'alabasi coin olib keladi.
          </EmptyState>
        </Card>
      )}

      {rest.length > 0 && (
        <Card pad={false} className="lb-list-card">
          <h2 className="sr-only">To'liq ro'yxat</h2>
          <ol className="lb-list" start={rest[0].position}>
            {rest.map((e) => {
              const mine = e.userId === myId;
              return (
                <li
                  key={e.userId}
                  ref={setMeRef(mine)}
                  tabIndex={mine ? -1 : undefined}
                  className={cx("lb-row", mine && "lb-row--me")}
                  aria-current={mine ? "true" : undefined}
                >
                  <span className="lb-row__pos tabular">{e.position}</span>
                  <Avatar name={e.displayName} id={e.userId} />
                  <span className="lb-row__who">
                    <span className="lb-row__name">
                      <span className="lb-row__name-text" title={e.displayName}>
                        {e.displayName}
                      </span>
                      {mine && (
                        <span className="lb-you">
                          <Badge tone="primary">Siz</Badge>
                        </span>
                      )}
                    </span>
                    <span className="lb-row__user">@{e.username}</span>
                  </span>
                  <span className="lb-row__rank">
                    <RankBadge rank={e.rank} />
                  </span>
                  <span className="lb-row__rank-icon" title={e.rank.name}>
                    <RankIcon rank={e.rank.key} />
                    <span className="sr-only">{e.rank.name}</span>
                  </span>
                  <CoinAmount value={e.coins} />
                </li>
              );
            })}
          </ol>
        </Card>
      )}

      {!meVisible && data.me.position > 0 && (
        <div className={cx("lb-me", "c-rank", `c-rank--${data.me.rank.key}`)} role="region" aria-label="Sizning o'rningiz">
          <span className="lb-me__pos tabular">#{data.me.position}</span>
          <Avatar name={myName} id={myId} size="sm" />
          <span className="lb-me__text">
            <span className="lb-me__label">Sizning o'rningiz</span>
            <span className="lb-me__name">{myName}</span>
          </span>
          <span className="lb-me__rank">
            <RankBadge rank={data.me.rank} />
          </span>
          <CoinAmount value={data.me.coins} />
          {inList && (
            <Button variant="soft" size="sm" onClick={scrollToMe}>
              Ko'rish
            </Button>
          )}
        </div>
      )}
    </>
  );
}

function Podium({
  entries,
  myId,
  setMeRef,
}: {
  entries: LeaderboardEntry[];
  myId: number;
  setMeRef: (mine: boolean) => (el: HTMLElement | null) => void;
}) {
  // Visual order 2-1-3; DOM order stays 1-2-3 so screen readers and keyboard read the real ranking.
  const place = (i: number) => (i === 0 ? "first" : i === 1 ? "second" : "third");
  return (
    <Card className="lb-podium-card">
      <h2 className="sr-only">Eng yaxshi uchlik</h2>
      <ol className="lb-podium">
        {entries.map((e, i) => {
          const mine = e.userId === myId;
          return (
            <li
              key={e.userId}
              ref={setMeRef(mine)}
              tabIndex={mine ? -1 : undefined}
              className={cx("lb-podium__item", `lb-podium__item--${place(i)}`, "c-rank", `c-rank--${e.rank.key}`, mine && "lb-podium__item--me")}
              aria-current={mine ? "true" : undefined}
            >
              <div className="lb-podium__person">
                <span className="lb-podium__avatar">
                  {i === 0 && <Crown className="lb-podium__crown" size={22} aria-hidden />}
                  <Avatar name={e.displayName} id={e.userId} size="lg" />
                </span>
                <span className="lb-podium__name">
                  {e.displayName}
                  {mine && <span className="sr-only"> (siz)</span>}
                </span>
                <span className="lb-podium__user">@{e.username}</span>
                <CoinAmount value={e.coins} className="lb-podium__coins" />
                <RankBadge rank={e.rank} />
              </div>
              <div className="lb-podium__step" aria-hidden>
                <span className="lb-podium__place tabular">{e.position}</span>
              </div>
              <span className="sr-only">{e.position}-o'rin</span>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

/* ------------------------------------------------------------------ ranks legend */

function RanksCard({
  ranks,
  loading,
  error,
  onRetry,
  myRank,
  myCoins,
}: {
  ranks: RankDef[] | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  myRank: RankInfo;
  myCoins: number;
}) {
  return (
    <Card className="lb-ranks">
      <CardHeader title="Ranglar" />
      <p className="lb-ranks__intro muted">Rang jami yig'ilgan coinlar bo'yicha beriladi: Bronzadan Olmosgacha.</p>

      <div className={cx("lb-progress", "c-rank", `c-rank--${myRank.key}`)}>
        <div className="lb-progress__top">
          <RankBadge rank={myRank} size="lg" />
          <CoinAmount value={myCoins} />
        </div>
        <ProgressBar
          tone="rank"
          value={myRank.progressPercent}
          label={myRank.next ? `${myRank.next.name} rangigacha progress` : "Eng yuqori rang"}
        />
        <p className="lb-progress__text">
          {myRank.next ? (
            <>
              <strong className="tabular">{fmt(myRank.next.coinsNeeded)}</strong> coin qoldi — keyingi rang:{" "}
              <strong>{myRank.next.name}</strong>
            </>
          ) : (
            "Tabriklaymiz! Siz eng yuqori rangdasiz."
          )}
        </p>
      </div>

      {error ? (
        <ErrorBlock message={`Ranglarni yuklab bo'lmadi: ${error}`} onRetry={onRetry} />
      ) : loading || !ranks ? (
        <div className="lb-ranks__skel">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} height={44} />
          ))}
        </div>
      ) : ranks.length === 0 ? (
        <EmptyState icon={<Trophy size={24} />} title="Ranglar topilmadi" />
      ) : (
        <ol className="lb-ranks__list">
          {ranks.map((r, i) => {
            const next = ranks[i + 1];
            const current = r.key === myRank.key;
            const achieved = myCoins >= r.minCoins;
            return (
              <li
                key={r.key}
                className={cx("lb-ranks__item", "c-rank", `c-rank--${r.key}`, current && "lb-ranks__item--current")}
                aria-current={current ? "true" : undefined}
              >
                <span className="lb-ranks__icon">
                  <RankIcon rank={r.key} size={20} />
                </span>
                <span className="lb-ranks__name">
                  {r.name}
                  {current && <Badge tone="primary">Siz</Badge>}
                </span>
                <span className="lb-ranks__range tabular">
                  {next ? `${fmt(r.minCoins)}–${fmt(next.minCoins - 1)}` : `${fmt(r.minCoins)}+`} coin
                </span>
                <span className="lb-ranks__state">
                  {achieved && <Check size={16} aria-hidden />}
                  <span className="sr-only">{achieved ? "erishilgan" : "hali erishilmagan"}</span>
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ skeleton */

function BoardSkeleton() {
  return (
    <div className="lb-skeleton" aria-busy="true" aria-label="Yuklanmoqda">
      <Card>
        <div className="lb-podium lb-podium--skeleton">
          {[0, 1, 2].map((i) => (
            <div key={i} className="lb-skel-col">
              <Skeleton width={48} height={48} radius={999} />
              <Skeleton width="70%" height={14} />
              <Skeleton height={i === 1 ? 96 : 64} />
            </div>
          ))}
        </div>
      </Card>
      <Card>
        <div className="lb-skel-list">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} height={48} />
          ))}
        </div>
      </Card>
    </div>
  );
}
