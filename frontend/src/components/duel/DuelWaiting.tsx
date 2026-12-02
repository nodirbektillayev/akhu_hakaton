// Waiting screens: searching the queue, waiting for a challenged classmate, incoming invites.
import { Link } from "react-router-dom";
import { Bot, Check, Swords, X } from "lucide-react";
import type { DuelInvite, DuelPlayer } from "../../api/duel";
import { useUser } from "../../state/auth";
import { Alert, Avatar, Button } from "../ui";
import { UnknownAvatar, clock, secondsLeft, useNow } from "./parts";

export function DuelSearching({
  topicTitle,
  since,
  botOffered,
  botHref,
  onCancel,
}: {
  topicTitle: string;
  /** performance.now() when the search started. */
  since: number;
  botOffered: boolean;
  botHref: string | null;
  onCancel: () => void;
}) {
  const user = useUser();
  const now = useNow(true, 500);
  const waited = Math.max(0, (now - since) / 1000);
  return (
    <div className="duel-wait">
      <div className="duel-radar" aria-hidden>
        <span className="duel-radar__ring" />
        <span className="duel-radar__ring" />
        <div className="duel-radar__pair">
          <Avatar name={user.displayName} id={user.id} size="lg" />
          <Swords size={20} className="duel-radar__swords" />
          <UnknownAvatar />
        </div>
      </div>
      <div className="duel-wait__text" role="status" aria-live="polite">
        <h2 className="duel-wait__title">Raqib qidirilmoqda…</h2>
        <p className="muted">{topicTitle}</p>
      </div>
      <p className="duel-wait__timer tabular" aria-label={`Kutish vaqti ${Math.floor(waited)} soniya`}>
        {clock(waited)}
      </p>
      {botOffered && (
        <Alert tone="info">
          Hozircha raqib topilmadi. Kutishda davom etishingiz yoki bot bilan o'ynashingiz mumkin.
        </Alert>
      )}
      <div className="duel-wait__actions">
        {botOffered && botHref && (
          <Link to={botHref} className="c-btn c-btn--primary">
            <Bot size={16} aria-hidden /> Bot bilan o'ynash
          </Link>
        )}
        <Button variant="secondary" icon={<X size={16} aria-hidden />} onClick={onCancel}>
          Bekor qilish
        </Button>
      </div>
    </div>
  );
}

export function DuelChallenging({
  to,
  topicTitle,
  until,
  onCancel,
}: {
  to: DuelPlayer | null;
  topicTitle: string;
  /** performance.now() deadline. */
  until: number;
  onCancel: () => void;
}) {
  const user = useUser();
  const now = useNow(true, 500);
  const left = secondsLeft(until, now);
  return (
    <div className="duel-wait">
      <div className="duel-radar" aria-hidden>
        <span className="duel-radar__ring" />
        <div className="duel-radar__pair">
          <Avatar name={user.displayName} id={user.id} size="lg" />
          <Swords size={20} className="duel-radar__swords" />
          {to ? <Avatar name={to.displayName} id={to.id} size="lg" /> : <UnknownAvatar />}
        </div>
      </div>
      <div className="duel-wait__text" role="status" aria-live="polite">
        <h2 className="duel-wait__title">Taklif yuborildi</h2>
        <p className="muted">
          {to ? `${to.displayName} javobi kutilmoqda` : "Javob kutilmoqda"} · {topicTitle}
        </p>
      </div>
      <p className="duel-wait__timer tabular" aria-label={`${left} soniya qoldi`}>
        {left} s
      </p>
      <div className="duel-wait__actions">
        <Button variant="secondary" icon={<X size={16} aria-hidden />} onClick={onCancel}>
          Taklifni bekor qilish
        </Button>
      </div>
    </div>
  );
}

export interface LiveInvite extends DuelInvite {
  /** performance.now() deadline. */
  until: number;
}

export function DuelInvites({
  invites,
  busyId,
  onRespond,
}: {
  invites: LiveInvite[];
  busyId: string | null;
  onRespond: (invite: LiveInvite, accept: boolean) => void;
}) {
  const now = useNow(invites.length > 0, 500);
  const live = invites.filter((i) => i.until > now);
  if (live.length === 0) return null;
  return (
    <section className="duel-invites" aria-label="Duel takliflari">
      {live.map((inv) => (
        <div key={inv.challengeId} className="duel-invite" role="alert">
          <Avatar name={inv.from.displayName} id={inv.from.id} />
          <div className="duel-invite__text">
            <p className="duel-invite__title">
              <strong>{inv.from.displayName}</strong> sizni duelga chaqirdi
            </p>
            <p className="subtle duel-invite__topic">
              {inv.topic.title} · <span className="tabular">{secondsLeft(inv.until, now)} s</span>
            </p>
          </div>
          <div className="duel-invite__actions">
            <Button
              size="sm"
              icon={<Check size={14} aria-hidden />}
              loading={busyId === inv.challengeId}
              onClick={() => onRespond(inv, true)}
            >
              Qabul qilish
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busyId === inv.challengeId}
              onClick={() => onRespond(inv, false)}
              aria-label={`${inv.from.displayName} taklifini rad etish`}
            >
              Rad etish
            </Button>
          </div>
        </div>
      ))}
    </section>
  );
}
