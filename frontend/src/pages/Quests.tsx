/* /quests — daily quests, coin shop, weekly league. Owned by the engagement feature. */
import { useCallback } from "react";
import { Coins, Gift, RefreshCw, Snowflake, Sparkles, Target } from "lucide-react";
import type { League, ShopState } from "../api/engagement";
import { useApi } from "../api/useApi";
import { LeagueSection } from "../components/engagement/LeagueSection";
import { ShopSection } from "../components/engagement/ShopSection";
import { QuestRow, ResetCountdown, SectionTitle, fmtNum, useDailyQuests } from "../components/engagement/shared";
import { Alert, Button, Card, Skeleton, cx } from "../components/ui";
import { useUser } from "../state/auth";
import "./quests.css";

export default function QuestsPage() {
  const user = useUser();
  const shop = useApi<ShopState>("/shop");
  const league = useApi<League>("/leagues/current");
  const setShop = shop.setData;
  const reloadLeague = league.reload;

  const quests = useDailyQuests(
    useCallback(
      (r: { balance: number }) => {
        setShop((prev) =>
          prev
            ? {
                ...prev,
                balance: r.balance,
                items: prev.items.map((i) => ({
                  ...i,
                  blockedReason:
                    i.owned >= i.maxOwned ? i.blockedReason : r.balance < i.price ? "insufficient_coins" : null,
                })),
              }
            : prev,
        );
        reloadLeague(); // quest coins count for this week's league
      },
      [setShop, reloadLeague],
    ),
  );

  const q = quests.data;
  const chestReady = q ? q.chest.total > 0 && q.chest.claimedCount === q.chest.total : false;
  const balance = shop.data?.balance ?? q?.balance;

  return (
    <div className="qp">
      <header className="qp-head">
        <div>
          <h1>Vazifalar</h1>
          <p className="muted">Har kuni 3 ta yangi vazifa. Bajaring, coin yig'ing, do'kondan sovg'a oling va haftalik ligada yuqoriga chiqing.</p>
        </div>
        <div className="qp-head__stats">
          {balance !== undefined && (
            <span className="qp-stat qp-stat--coin" title="Hamyondagi coinlar">
              <Coins size={16} aria-hidden />
              <span className="tabular">{fmtNum(balance)}</span>
              <span className="sr-only"> coin hamyonda</span>
            </span>
          )}
          {shop.data && (
            <span className="qp-stat qp-stat--freeze" title="Streak muzlatgichlar">
              <Snowflake size={16} aria-hidden />
              <span className="tabular">
                {shop.data.streakFreeze.owned}/{shop.data.streakFreeze.max}
              </span>
              <span className="sr-only"> streak muzlatgich</span>
            </span>
          )}
        </div>
      </header>

      <div className="qp-layout">
        <div className="qp-main">
          <section className="eng-section" aria-labelledby="qp-daily-title">
            <SectionTitle
              id="qp-daily-title"
              icon={<Target size={18} />}
              action={q ? <ResetCountdown resetsAt={q.resetsAt} onReset={quests.reload} /> : undefined}
            >
              Bugungi vazifalar
            </SectionTitle>
            {q ? (
              <Card className="qp-daily">
                <ul className="eng-quests" aria-label="Bugungi vazifalar">
                  {q.quests.map((quest) => (
                    <QuestRow
                      key={quest.id}
                      quest={quest}
                      onClaim={quests.claim}
                      claiming={quests.claimingId === quest.id}
                      celebrate={quests.celebrateId === quest.id}
                    />
                  ))}
                </ul>
                <div
                  className={cx(
                    "qp-chest",
                    q.chest.claimed && "qp-chest--open",
                    quests.chestJustOpened && "qp-chest--burst",
                    chestReady && !q.chest.claimed && "qp-chest--ready",
                  )}
                >
                  <span className="qp-chest__icon" aria-hidden>
                    {q.chest.claimed ? <Sparkles size={26} /> : <Gift size={26} />}
                  </span>
                  <div className="qp-chest__body">
                    <div className="qp-chest__title">
                      {q.chest.claimed ? "Bonus sandiq ochildi!" : "Bonus sandiq"}
                    </div>
                    <div className="qp-chest__text">
                      {q.chest.claimed
                        ? `+${q.chest.coins} coin hamyoningizga qo'shildi. Ertaga yana keling!`
                        : `Uchala vazifa mukofotini oling va +${q.chest.coins} coin bonus oling.`}
                    </div>
                    <div className="qp-chest__pips" aria-label={`${q.chest.claimedCount} / ${q.chest.total} mukofot olindi`}>
                      {Array.from({ length: q.chest.total }, (_, i) => (
                        <span key={i} className={cx("qp-pip", i < q.chest.claimedCount && "qp-pip--on")} aria-hidden />
                      ))}
                    </div>
                  </div>
                  <span className="qp-chest__coins tabular" aria-hidden>
                    +{q.chest.coins}
                  </span>
                </div>
              </Card>
            ) : quests.error && !quests.loading ? (
              <Card>
                <div className="eng-error">
                  <Alert tone="danger">Vazifalarni yuklab bo'lmadi: {quests.error.message}</Alert>
                  <Button variant="secondary" size="sm" icon={<RefreshCw size={14} aria-hidden />} onClick={quests.reload}>
                    Qayta urinish
                  </Button>
                </div>
              </Card>
            ) : (
              <div className="eng-skel" aria-busy="true">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} height={84} radius={16} />
                ))}
              </div>
            )}
          </section>

          <ShopSection
            shop={shop.data}
            error={shop.error?.message ?? null}
            loading={shop.loading}
            onReload={shop.reload}
            onChange={(s) => {
              setShop(() => s);
              reloadLeague(); // equipped frame shows in the league list
            }}
            me={{ id: user.id, displayName: user.displayName }}
          />
        </div>

        <div className="qp-side">
          <LeagueSection
            league={league.data}
            error={league.error?.message ?? null}
            loading={league.loading}
            onReload={league.reload}
          />
        </div>
      </div>
    </div>
  );
}
