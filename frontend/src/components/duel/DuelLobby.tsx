// Duel lobby: pick a watched topic, search for a random opponent or challenge a classmate.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Coins, Lock, RefreshCw, Search, Swords, Users } from "lucide-react";
import { errorMessage } from "../../api/client";
import { duelApi, type DuelOpponent, type DuelTopic, type MyDuels } from "../../api/duel";
import { Alert, Avatar, Badge, Button, EmptyState, RankBadge, Skeleton, cx } from "../ui";

const OUTCOME_LABEL = { win: "G'alaba", lose: "Mag'lubiyat", draw: "Durang" } as const;

function Opponents({
  topicId,
  disabled,
  onChallenge,
}: {
  topicId: number;
  disabled: boolean;
  onChallenge: (o: DuelOpponent) => void;
}) {
  const [list, setList] = useState<DuelOpponent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    duelApi
      .opponents(topicId)
      .then((r) => {
        if (!alive) return;
        setList(r.opponents);
        setError(null);
      })
      .catch((e) => alive && setError(errorMessage(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [topicId, nonce]);

  return (
    <section className="c-card duel-card" aria-labelledby="duel-classmates">
      <div className="duel-card__head">
        <h2 id="duel-classmates" className="duel-card__title">
          <Users size={18} aria-hidden /> Kursdoshni chaqirish
        </h2>
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          aria-label="Ro'yxatni yangilash"
          loading={loading}
          icon={<RefreshCw size={16} aria-hidden />}
          onClick={() => setNonce((n) => n + 1)}
        />
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {!list && !error && (
        <div className="duel-opps">
          <Skeleton height={48} />
          <Skeleton height={48} />
        </div>
      )}
      {list && list.length === 0 && (
        <p className="muted duel-card__empty">Bu kursda hozircha boshqa o'quvchi yo'q.</p>
      )}
      {list && list.length > 0 && (
        <ul className="duel-opps">
          {list.map((o) => {
            const status = o.busy ? "Duelda" : !o.ready ? "Battle'dan o'tmagan" : o.online ? "Duel sahifasida" : "Oflayn bo'lishi mumkin";
            return (
              <li key={o.id} className="duel-opp">
                <span className="duel-opp__avatar">
                  <Avatar name={o.displayName} id={o.id} />
                  <span className={cx("duel-dot", o.online && "duel-dot--on")} aria-hidden />
                </span>
                <span className="duel-opp__who">
                  <span className="duel-opp__name">{o.displayName}</span>
                  <span className="duel-opp__meta">
                    <RankBadge rank={o.rank} />
                    <span className="subtle">{status}</span>
                  </span>
                </span>
                <Button
                  size="sm"
                  variant="soft"
                  icon={<Swords size={14} aria-hidden />}
                  disabled={disabled || !o.ready || o.busy}
                  onClick={() => onChallenge(o)}
                  aria-label={`${o.displayName}ni duelga chaqirish`}
                >
                  Chaqirish
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="subtle duel-card__hint">Taklif 30 soniya amal qiladi. Kursdoshingizga bildirishnoma boradi.</p>
    </section>
  );
}

function Stats({ me }: { me: MyDuels | null }) {
  if (!me) {
    return (
      <div className="duel-stats">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} height={64} />
        ))}
      </div>
    );
  }
  const s = me.stats;
  return (
    <dl className="duel-stats">
      <div className="duel-stat duel-stat--win">
        <dt>G'alaba</dt>
        <dd className="tabular">{s.wins}</dd>
      </div>
      <div className="duel-stat">
        <dt>Mag'lubiyat</dt>
        <dd className="tabular">{s.losses}</dd>
      </div>
      <div className="duel-stat">
        <dt>Durang</dt>
        <dd className="tabular">{s.draws}</dd>
      </div>
      <div className="duel-stat duel-stat--coin">
        <dt>Bugungi mukofot</dt>
        <dd className="tabular">
          <Coins size={16} aria-hidden />
          {s.rewardedWinsToday}/{s.dailyRewardCap}
        </dd>
      </div>
    </dl>
  );
}

export function DuelLobby({
  topics,
  topicsError,
  selectedId,
  onSelect,
  onSearch,
  onChallenge,
  searching,
  connected,
  me,
}: {
  topics: DuelTopic[] | null;
  topicsError: string | null;
  selectedId: number | null;
  onSelect: (topicId: number) => void;
  onSearch: (topicId: number) => void;
  onChallenge: (topicId: number, opponent: DuelOpponent) => void;
  searching: boolean;
  connected: boolean;
  me: MyDuels | null;
}) {
  const ready = topics?.filter((t) => t.ready) ?? [];
  const locked = topics?.filter((t) => !t.ready) ?? [];
  const selected = topics?.find((t) => t.id === selectedId) ?? null;
  const multiCourse = new Set(topics?.map((t) => t.courseId)).size > 1;

  return (
    <div className="duel-lobby">
      <Stats me={me} />

      <section className="c-card duel-card" aria-labelledby="duel-topics">
        <h2 id="duel-topics" className="duel-card__title">
          <Swords size={18} aria-hidden /> Mavzuni tanlang
        </h2>
        {topicsError && <Alert tone="danger">{topicsError}</Alert>}
        {!topics && !topicsError && (
          <div className="duel-topics">
            <Skeleton height={56} />
            <Skeleton height={56} />
          </div>
        )}
        {topics && topics.length === 0 && (
          <EmptyState
            icon={<Swords size={22} />}
            title="Hali kursga yozilmagansiz"
            action={
              <Link to="/courses" className="c-btn c-btn--primary">
                Kurslarni ko'rish
              </Link>
            }
          >
            Duel kursdagi mavzular bo'yicha o'tadi.
          </EmptyState>
        )}
        {topics && topics.length > 0 && ready.length === 0 && (
          <Alert tone="info">Duel ochilishi uchun avval biror mavzuning Battle'idan o'ting (videoni ko'ring va botni yenging).</Alert>
        )}
        {ready.length > 0 && (
          <fieldset className="duel-topics">
            <legend className="sr-only">Duel mavzusi</legend>
            {ready.map((t) => (
              <label key={t.id} className="duel-topic">
                <input
                  type="radio"
                  name="duel-topic"
                  className="sr-only"
                  value={t.id}
                  checked={selectedId === t.id}
                  onChange={() => onSelect(t.id)}
                />
                <span className="duel-topic__pos tabular" aria-hidden>
                  {t.position}
                </span>
                <span className="duel-topic__text">
                  <span className="duel-topic__title">{t.title}</span>
                  {multiCourse && <span className="subtle duel-topic__course">{t.courseTitle}</span>}
                </span>
                {t.waiting > 0 && (
                  <Badge tone="success" size="md">
                    <span className="tabular">{t.waiting}</span> kutmoqda
                  </Badge>
                )}
              </label>
            ))}
          </fieldset>
        )}
        {locked.length > 0 && (
          <details className="duel-locked">
            <summary>
              <Lock size={14} aria-hidden /> Qulflangan mavzular ({locked.length})
            </summary>
            <ul>
              {locked.map((t) => (
                <li key={t.id}>
                  <Link to={`/courses/${t.courseId}/topics/${t.id}`}>{t.title}</Link>
                  <span className="subtle"> — avval Battle'dan o'ting</span>
                </li>
              ))}
            </ul>
          </details>
        )}

        {selected && selected.ready && (
          <div className="duel-go">
            <Button
              size="lg"
              block
              icon={<Search size={18} aria-hidden />}
              loading={searching}
              disabled={!connected}
              onClick={() => onSearch(selected.id)}
            >
              Raqib qidirish
            </Button>
            <p className="subtle duel-go__hint">
              <Coins size={14} aria-hidden /> G'alaba uchun +{me?.stats.winCoins ?? 8} coin (kuniga {me?.stats.dailyRewardCap ?? 5} ta
              g'alaba, bir raqib bilan kuniga 2 marta)
            </p>
          </div>
        )}
      </section>

      {selected && selected.ready && (
        <Opponents topicId={selected.id} disabled={!connected} onChallenge={(o) => onChallenge(selected.id, o)} />
      )}

      {me && me.recent.length > 0 && (
        <section className="c-card duel-card" aria-labelledby="duel-history">
          <h2 id="duel-history" className="duel-card__title">
            So'nggi duellar
          </h2>
          <ul className="duel-history">
            {me.recent.slice(0, 6).map((d) => (
              <li key={d.id} className="duel-history__item" data-outcome={d.outcome}>
                <Avatar name={d.opponent.displayName} id={d.opponent.id} size="sm" />
                <span className="duel-history__who">
                  <span className="duel-history__name">{d.opponent.displayName}</span>
                  <span className="subtle duel-history__topic">{d.topic.title}</span>
                </span>
                <span className="duel-history__score tabular">
                  {d.myScore}:{d.opponentScore}
                </span>
                <span className={cx("duel-history__outcome", `duel-history__outcome--${d.outcome}`)}>
                  {OUTCOME_LABEL[d.outcome]}
                  {d.reason === "forfeit" && <span className="subtle"> · tark</span>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
