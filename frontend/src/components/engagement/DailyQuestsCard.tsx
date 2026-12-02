/* Compact daily quests card for the Dashboard:
     import { DailyQuestsCard } from "../components/engagement/DailyQuestsCard";
     <DailyQuestsCard />                                                          */
import { Link } from "react-router-dom";
import { ChevronRight, Gift, RefreshCw, Target } from "lucide-react";
import { Alert, Button, Card, CardHeader, Skeleton, cx } from "../ui";
import { QuestRow, ResetCountdown, useDailyQuests } from "./shared";

export function DailyQuestsCard({ className }: { className?: string }) {
  const q = useDailyQuests();
  const data = q.data;
  const allClaimed = data ? data.chest.claimedCount === data.chest.total && data.chest.total > 0 : false;

  return (
    <Card className={cx("eng-card", className)} aria-labelledby="eng-daily-card-title">
      <CardHeader
        title={<span id="eng-daily-card-title">Kunlik vazifalar</span>}
        icon={<Target size={18} aria-hidden />}
        action={data ? <ResetCountdown resetsAt={data.resetsAt} onReset={q.reload} compact /> : undefined}
      />
      {data ? (
        <>
          <ul className="eng-quests" aria-label="Bugungi vazifalar">
            {data.quests.map((quest) => (
              <QuestRow
                key={quest.id}
                quest={quest}
                compact
                onClaim={q.claim}
                claiming={q.claimingId === quest.id}
                celebrate={q.celebrateId === quest.id}
              />
            ))}
          </ul>
          <div className="eng-card__foot">
            <span className={cx("eng-chest-mini", (allClaimed || data.chest.claimed) && "eng-chest-mini--open")}>
              <Gift size={16} aria-hidden />
              {data.chest.claimed
                ? `Sandiq ochildi: +${data.chest.coins}`
                : `Sandiq: ${data.chest.claimedCount}/${data.chest.total}`}
            </span>
            <Link to="/quests" className="eng-link">
              Barchasi <ChevronRight size={14} aria-hidden />
            </Link>
          </div>
        </>
      ) : q.error && !q.loading ? (
        <div className="eng-error">
          <Alert tone="danger">Vazifalarni yuklab bo'lmadi: {q.error.message}</Alert>
          <Button variant="secondary" size="sm" icon={<RefreshCw size={14} aria-hidden />} onClick={q.reload}>
            Qayta urinish
          </Button>
        </div>
      ) : (
        <div className="eng-skel" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={44} radius={12} />
          ))}
        </div>
      )}
    </Card>
  );
}

export default DailyQuestsCard;
