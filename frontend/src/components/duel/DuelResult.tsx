// Final screen of a live duel: outcome, coins (with the anti-farming note), review, rematch.
import { useEffect, useRef } from "react";
import { Check, Coins, Handshake, Medal, RotateCcw, Search, Swords, Trophy, X } from "lucide-react";
import { COIN_NOTE_TEXT, type DuelFinished } from "../../api/duel";
import { scrollBehavior } from "../../lib/motion";
import { Alert, Avatar, Button } from "../ui";
import "../Battle.css";

const LETTERS = ["A", "B", "C", "D"];

function Confetti() {
  return (
    <div className="battle-confetti" aria-hidden>
      {Array.from({ length: 14 }, (_, i) => (
        <span key={i} />
      ))}
    </div>
  );
}

export function DuelResult({
  result,
  rematchBusy,
  onRematch,
  onNewOpponent,
  onLobby,
}: {
  result: DuelFinished;
  rematchBusy: boolean;
  onRematch: () => void;
  onNewOpponent: () => void;
  onLobby: () => void;
}) {
  const heroRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    heroRef.current?.focus({ preventScroll: true });
    heroRef.current?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
  }, []);

  const me = result.players.find((p) => p.id === result.you)!;
  const opp = result.players.find((p) => p.id !== result.you)!;
  const outcome = result.winnerId === null ? "draw" : result.winnerId === me.id ? "win" : "lose";
  const Icon = outcome === "win" ? Trophy : outcome === "draw" ? Handshake : Medal;
  let title = outcome === "win" ? "G'alaba!" : outcome === "draw" ? "Durang!" : `${opp.displayName} yutdi`;
  let sub: string | null = null;
  if (result.reason === "forfeit") {
    sub = result.forfeitUserId === me.id ? "Siz duelni tark etdingiz." : `${opp.displayName} duelni tark etdi.`;
  } else if (result.reason === "abandoned") {
    title = "Duel to'xtatildi";
    sub = "Ikkala o'yinchi ham aloqani yo'qotdi.";
  }

  return (
    <div className="battle-result duel-result">
      <div
        className={`battle-hero battle-hero--${outcome === "lose" ? "lose" : outcome === "win" ? "win" : "draw"}`}
        ref={heroRef}
        tabIndex={-1}
        role="status"
        aria-live="polite"
      >
        {outcome === "win" && <Confetti />}
        <span className="battle-hero__icon" aria-hidden>
          <Icon size={36} />
        </span>
        <h2 className="battle-hero__title">{title}</h2>
        <p className="battle-hero__score tabular">
          <span className="sr-only">Hisob: </span>
          Siz {me.score} : {opp.score} {opp.displayName}
        </p>
        {sub && <p className="subtle">{sub}</p>}
      </div>

      <dl className="battle-stats">
        <div className="battle-stat">
          <dt>To'g'ri javoblar</dt>
          <dd className="tabular">
            {me.correctCount}/{result.review.length || 5}
          </dd>
        </div>
        <div className="battle-stat battle-stat--coin">
          <dt>Coin</dt>
          <dd className="tabular">
            <Coins size={18} aria-hidden />+{result.coinsAwarded}
          </dd>
        </div>
        <div className="battle-stat battle-stat--wide">
          <dt>Raqib</dt>
          <dd className="duel-result__opp">
            <Avatar name={opp.displayName} id={opp.id} size="sm" />
            <span className="duel-result__opp-name">{opp.displayName}</span>
            <span className="subtle tabular">
              {opp.correctCount} to'g'ri · {opp.score} ball
            </span>
          </dd>
        </div>
      </dl>

      {result.coinNote && <Alert tone="info">{COIN_NOTE_TEXT[result.coinNote]}</Alert>}

      {result.review.length > 0 && (
        <section className="battle-review" aria-labelledby="duel-review-title">
          <h3 id="duel-review-title">Javoblar tahlili</h3>
          <ol className="battle-review__list">
            {result.review.map((r, i) => {
              const mine = r.answers.find((a) => a.userId === me.id);
              const theirs = r.answers.find((a) => a.userId === opp.id);
              const ok = Boolean(mine?.correct);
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
                    <li data-kind="correct">
                      <span className="battle-review__label">To'g'ri javob:</span> {LETTERS[r.correctIndex]}.{" "}
                      {r.options[r.correctIndex]}
                    </li>
                    {mine && !mine.correct && (
                      <li data-kind="wrong">
                        <span className="battle-review__label">Siz:</span>{" "}
                        {mine.choice === null ? "javob bermadingiz" : `${LETTERS[mine.choice]}. ${r.options[mine.choice]}`}
                      </li>
                    )}
                    <li className="duel-review__opp">
                      <span className="battle-review__label">{opp.displayName}:</span>{" "}
                      {theirs?.choice === null || theirs === undefined
                        ? "javob bermadi"
                        : `${LETTERS[theirs.choice]} — ${theirs.correct ? "to'g'ri" : "noto'g'ri"}`}
                    </li>
                  </ul>
                  {r.explanation && <p className="battle-review__exp">{r.explanation}</p>}
                </li>
              );
            })}
          </ol>
        </section>
      )}

      <div className="battle-actions">
        <Button icon={<RotateCcw size={16} aria-hidden />} loading={rematchBusy} onClick={onRematch}>
          Revansh
        </Button>
        <Button variant="secondary" icon={<Search size={16} aria-hidden />} onClick={onNewOpponent}>
          Yangi raqib
        </Button>
        <Button variant="ghost" icon={<Swords size={16} aria-hidden />} onClick={onLobby}>
          Duel menyusi
        </Button>
      </div>
    </div>
  );
}
