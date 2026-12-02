/* Shared pieces for daily quests / shop / league. Styles: ./engagement.css (prefix .eng-). */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  BookPlus,
  Check,
  CirclePlay,
  Clock,
  Coins,
  Gamepad2,
  MessageCircle,
  Radio,
  Swords,
  Target,
  Trophy,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { ApiError, errorMessage } from "../../api/client";
import { claimQuest, fetchQuests, TIER_LABELS, type ClaimResult, type Quest, type TodayQuests } from "../../api/engagement";
import { useAuth } from "../../state/auth";
import { Avatar, Button, ProgressBar, cx, useToast } from "../ui";
import "./engagement.css";

const QUEST_ICONS: Record<string, LucideIcon> = {
  clock: Clock,
  play: CirclePlay,
  "message-circle": MessageCircle,
  radio: Radio,
  "book-plus": BookPlus,
  swords: Swords,
  zap: Zap,
  "gamepad-2": Gamepad2,
  trophy: Trophy,
};

export const fmtNum = (n: number) => Math.round(n).toLocaleString("uz-UZ");

/* ---------------- countdown ---------------- */

/** Seconds until `iso`, ticking every second (0 once passed). */
export function useCountdown(iso: string | null | undefined): number {
  const target = iso ? Date.parse(iso) : NaN;
  const calc = useCallback(() => (Number.isFinite(target) ? Math.max(0, Math.ceil((target - Date.now()) / 1000)) : 0), [target]);
  const [left, setLeft] = useState(calc);
  useEffect(() => {
    setLeft(calc());
    if (!Number.isFinite(target)) return;
    const t = window.setInterval(() => setLeft(calc()), 1000);
    return () => window.clearInterval(t);
  }, [calc, target]);
  return left;
}

const pad = (n: number) => String(n).padStart(2, "0");
export function fmtClock(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

/** "5 soat 12 daqiqa" for screen readers. */
export function fmtSpoken(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  if (h > 0) return `${h} soat ${m} daqiqa`;
  if (m > 0) return `${m} daqiqa`;
  return `${totalSeconds} soniya`;
}

export function ResetCountdown({ resetsAt, onReset, compact }: { resetsAt: string; onReset?: () => void; compact?: boolean }) {
  const left = useCountdown(resetsAt);
  const fired = useRef(false);
  useEffect(() => {
    fired.current = false;
  }, [resetsAt]);
  useEffect(() => {
    if (left === 0 && !fired.current && onReset) {
      fired.current = true;
      // Give the server a moment past midnight.
      const t = window.setTimeout(onReset, 1500);
      return () => window.clearTimeout(t);
    }
  }, [left, onReset]);
  return (
    <span className={cx("eng-countdown", compact && "eng-countdown--compact")} title="Toshkent vaqti bilan yarim tunda yangilanadi">
      <Clock size={14} aria-hidden />
      <span className="sr-only">Yangilanishgacha {fmtSpoken(left)}</span>
      <span aria-hidden>
        {compact ? "" : "Yangilanishga "}
        <time className="tabular">{fmtClock(left)}</time>
      </span>
    </span>
  );
}

/* ---------------- quests state ---------------- */

export interface DailyQuestsState {
  data: TodayQuests | null;
  error: ApiError | null;
  loading: boolean;
  reload: () => void;
  claim: (q: Quest) => Promise<ClaimResult | null>;
  claimingId: number | null;
  /** Quest just claimed (drives the celebration). */
  celebrateId: number | null;
  /** True right after the chest opened. */
  chestJustOpened: boolean;
}

/** Today's quests + claiming, with toasts and header coin update. */
export function useDailyQuests(onClaimed?: (r: ClaimResult) => void): DailyQuestsState {
  const [data, setData] = useState<TodayQuests | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);
  const [claimingId, setClaimingId] = useState<number | null>(null);
  const [celebrateId, setCelebrateId] = useState<number | null>(null);
  const [chestJustOpened, setChestJustOpened] = useState(false);
  const toast = useToast();
  const { patchUser } = useAuth();
  const onClaimedRef = useRef(onClaimed);
  onClaimedRef.current = onClaimed;

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    fetchQuests(ctrl.signal)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => {
        if ((e as Error).name === "AbortError") return;
        setError(e instanceof ApiError ? e : new ApiError(0, "UNKNOWN", "Xatolik"));
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  const claim = useCallback(
    async (q: Quest) => {
      setClaimingId(q.id);
      try {
        const r = await claimQuest(q.id);
        setData(r);
        setCelebrateId(q.id);
        window.setTimeout(() => setCelebrateId((id) => (id === q.id ? null : id)), 1600);
        patchUser({ coins: r.lifetimeCoins, rank: r.rank });
        if (r.chestOpened) {
          setChestJustOpened(true);
          window.setTimeout(() => setChestJustOpened(false), 2200);
          toast({ tone: "coin", title: `Sandiq ochildi! +${r.chest.coins} coin`, body: `"${q.title}" uchun +${q.reward} coin ham olindi.` });
        } else {
          toast({ tone: "coin", title: `+${r.coinsAwarded} coin`, body: `"${q.title}" vazifasi uchun mukofot.` });
        }
        onClaimedRef.current?.(r);
        return r;
      } catch (e) {
        const code = e instanceof ApiError ? e.code : "";
        if (code === "QUEST_EXPIRED" || code === "QUEST_ALREADY_CLAIMED") reload();
        toast({ tone: "danger", title: "Mukofotni olib bo'lmadi", body: errorMessage(e) });
        return null;
      } finally {
        setClaimingId(null);
      }
    },
    [patchUser, reload, toast],
  );

  return { data, error, loading, reload, claim, claimingId, celebrateId, chestJustOpened };
}

/* ---------------- quest row ---------------- */

export function QuestRow({
  quest,
  onClaim,
  claiming,
  celebrate,
  compact,
}: {
  quest: Quest;
  onClaim: (q: Quest) => void;
  claiming: boolean;
  celebrate: boolean;
  compact?: boolean;
}) {
  const Icon = QUEST_ICONS[quest.icon] ?? Target;
  const pct = quest.target > 0 ? (quest.progress / quest.target) * 100 : 0;
  const state = quest.claimed ? "claimed" : quest.completed ? "ready" : "open";
  return (
    <li className={cx("eng-quest", `eng-quest--${state}`, compact && "eng-quest--compact", celebrate && "eng-quest--celebrate")}>
      <span className={cx("eng-quest__icon", `eng-quest__icon--${quest.tier}`)} aria-hidden>
        {quest.claimed ? <Check size={18} /> : <Icon size={18} />}
      </span>
      <div className="eng-quest__body">
        <div className="eng-quest__top">
          <span className="eng-quest__title">{quest.title}</span>
          {!compact && <span className={cx("eng-tier", `eng-tier--${quest.tier}`)}>{TIER_LABELS[quest.tier]}</span>}
        </div>
        {!compact && <p className="eng-quest__desc">{quest.description}</p>}
        <div className="eng-quest__progress">
          <ProgressBar
            value={pct}
            size="sm"
            tone={quest.claimed || quest.completed ? "success" : "primary"}
            label={`${quest.title}: ${quest.progress} / ${quest.target}`}
          />
          <span className="eng-quest__count tabular" aria-hidden>
            {quest.progress}/{quest.target}
          </span>
        </div>
      </div>
      <div className="eng-quest__action">
        {quest.claimed ? (
          <span className="eng-quest__done">
            <Check size={14} aria-hidden /> Olindi
          </span>
        ) : quest.completed ? (
          <Button
            size="sm"
            variant="primary"
            loading={claiming}
            onClick={() => onClaim(quest)}
            aria-label={`"${quest.title}" uchun ${quest.reward} coin olish`}
            icon={<Coins size={14} aria-hidden />}
          >
            +{quest.reward}
          </Button>
        ) : (
          <span className="eng-quest__reward" title="Mukofot">
            <Coins size={14} aria-hidden />
            <span className="tabular">{quest.reward}</span>
            <span className="sr-only"> coin mukofot</span>
          </span>
        )}
      </div>
      {celebrate && <Burst />}
    </li>
  );
}

/** Coin burst around a just-claimed row. Hidden with prefers-reduced-motion (CSS). */
export function Burst() {
  return (
    <span className="eng-burst" aria-hidden>
      {Array.from({ length: 8 }, (_, i) => (
        <span key={i} className="eng-burst__dot" style={{ ["--i" as string]: i }} />
      ))}
    </span>
  );
}

/* ---------------- avatar frame ---------------- */

export const FRAME_IDS = ["frame_sky", "frame_emerald", "frame_sunset", "frame_gold"] as const;

/** Avatar with an optional cosmetic frame ring (frame id from the shop). */
export function FramedAvatar({
  name,
  id,
  frame,
  size = "md",
}: {
  name: string;
  id: number;
  frame: string | null | undefined;
  size?: "sm" | "md" | "lg";
}) {
  const known = frame && (FRAME_IDS as readonly string[]).includes(frame) ? frame : null;
  return (
    <span className={cx("eng-frame", known && `eng-frame--${known.replace("frame_", "")}`, `eng-frame--${size}`)}>
      <Avatar name={name} id={id} size={size} />
    </span>
  );
}

export function SectionTitle({ icon, children, action, id }: { icon: ReactNode; children: ReactNode; action?: ReactNode; id?: string }) {
  return (
    <div className="eng-section-title">
      <h2 id={id}>
        <span className="eng-section-title__icon" aria-hidden>
          {icon}
        </span>
        {children}
      </h2>
      {action}
    </div>
  );
}
