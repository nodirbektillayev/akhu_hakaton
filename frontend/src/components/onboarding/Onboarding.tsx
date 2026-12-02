/* First-visit guide on the dashboard: explains the learning loop
   Kursga yozilish → video dars → Battle → coin + streak → Bronza…Olmos.
   Shown automatically to users without enrollments; dismissal is remembered per user. */
import { forwardRef, useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, BookOpen, Flame, HelpCircle, PlayCircle, Sparkles, Swords, Trophy, X } from "lucide-react";
import type { RankKey } from "../../api/types";
import { Button, RankBadge, cx } from "../ui";
import "./onboarding.css";

const STORAGE_PREFIX = "bilim:onboarding:v1:";

const RANKS: Array<{ key: RankKey; name: string }> = [
  { key: "bronze", name: "Bronza" },
  { key: "silver", name: "Kumush" },
  { key: "gold", name: "Oltin" },
  { key: "platinum", name: "Platina" },
  { key: "diamond", name: "Olmos" },
];

function readDismissed(userId: number): boolean {
  try {
    return window.localStorage.getItem(STORAGE_PREFIX + userId) === "dismissed";
  } catch {
    return false;
  }
}

function writeDismissed(userId: number) {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + userId, "dismissed");
  } catch {
    /* storage blocked (private mode): the guide just shows again next visit */
  }
}

/**
 * Open/close state for the guide. Opens by itself only for users with no enrollments
 * who haven't dismissed it; `show()` reopens it on demand ("Qanday ishlaydi?").
 */
export function useOnboarding(userId: number, hasEnrollments: boolean) {
  const [open, setOpen] = useState(() => !hasEnrollments && !readDismissed(userId));
  /** True when the user reopened it, so the card should take focus. */
  const [requested, setRequested] = useState(false);
  const show = useCallback(() => {
    setRequested(true);
    setOpen(true);
  }, []);
  const dismiss = useCallback(() => {
    writeDismissed(userId);
    setRequested(false);
    setOpen(false);
  }, [userId]);
  return { open, requested, show, dismiss };
}

/** Small "Qanday ishlaydi?" trigger that reopens the guide. */
export const OnboardingLink = forwardRef<HTMLButtonElement, { onClick: () => void }>(
  function OnboardingLink({ onClick }, ref) {
    return (
      <Button
        ref={ref}
        variant="ghost"
        size="sm"
        className="onb-link"
        icon={<HelpCircle size={16} aria-hidden />}
        onClick={onClick}
      >
        Qanday ishlaydi?
      </Button>
    );
  },
);

interface Step {
  icon: ReactNode;
  tone: "primary" | "battle" | "streak" | "rank";
  title: string;
  body: ReactNode;
  extra?: ReactNode;
}

export function OnboardingCard({
  goalMinutes,
  hasEnrollments,
  focusOnMount,
  onDismiss,
}: {
  goalMinutes: number;
  hasEnrollments: boolean;
  /** Move focus to the heading (when the user reopened the guide). */
  focusOnMount: boolean;
  onDismiss: () => void;
}) {
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (focusOnMount) headingRef.current?.focus();
  }, [focusOnMount]);

  const steps: Step[] = [
    {
      icon: <BookOpen size={20} />,
      tone: "primary",
      title: "Kursga yoziling",
      body: "Kurslar bo'limidan o'zingizga mos kursni tanlang — yozilish bepul.",
    },
    {
      icon: <PlayCircle size={20} />,
      tone: "primary",
      title: "Video darsni ko'ring",
      body: "Har bir dars qisqa video. Oxirigacha ko'rsangiz, shu darsning Battle'i ochiladi.",
    },
    {
      icon: <Swords size={20} />,
      tone: "battle",
      title: "Battle'da g'olib bo'ling",
      body: (
        <>
          Botga qarshi 5 ta savol: qancha tez va to'g'ri javob bersangiz, shuncha ko'p ball. <strong>O'yinlar</strong>{" "}
          bo'limida boshqa o'quvchilar bilan duel va mini o'yinlar ham bor.
        </>
      ),
    },
    {
      icon: <Flame size={20} />,
      tone: "streak",
      title: "Coin va streak yig'ing",
      body: (
        <>
          G'alabalar, yutuqlar va <strong>Vazifalar</strong> bo'limidagi kunlik vazifalar coin olib keladi. Har kuni{" "}
          <strong>{goalMinutes} daqiqa</strong> o'rgansangiz — kunlik maqsad bajariladi va streak o'sadi.
        </>
      ),
    },
    {
      icon: <Trophy size={20} />,
      tone: "rank",
      title: "Rangingizni oshiring",
      body: "Yig'ilgan coinlar sizni Bronzadan Olmosgacha ko'taradi.",
      extra: (
        <ol className="onb-ranks" aria-label="Ranglar, pastdan yuqoriga">
          {RANKS.map((r, i) => (
            <li key={r.key} className="onb-ranks__item">
              <RankBadge rank={r} />
              {i < RANKS.length - 1 && <ArrowRight size={12} className="onb-ranks__arrow" aria-hidden />}
            </li>
          ))}
        </ol>
      ),
    },
  ];

  return (
    <section className="c-card onb" aria-labelledby={titleId}>
      <div className="onb__head">
        <span className="onb__badge" aria-hidden>
          <Sparkles size={22} />
        </span>
        <div className="onb__intro">
          <h2 id={titleId} ref={headingRef} tabIndex={-1} className="onb__title">
            Bilimga xush kelibsiz!
          </h2>
          <p className="muted">Bu yerda o'rganish o'yinga o'xshaydi — 5 qadamda qanday ishlashini ko'ring.</p>
        </div>
        <Button variant="ghost" size="sm" iconOnly aria-label="Qo'llanmani yopish" onClick={onDismiss} className="onb__close">
          <X size={18} aria-hidden />
        </Button>
      </div>

      <ol className="onb__steps">
        {steps.map((s, i) => (
          <li key={s.title} className={cx("onb-step", `onb-step--${s.tone}`)}>
            <span className="onb-step__icon" aria-hidden>
              {s.icon}
            </span>
            <div className="onb-step__body">
              <span className="onb-step__num" aria-hidden>
                {i + 1}-qadam
              </span>
              <h3 className="onb-step__title">{s.title}</h3>
              <p className="onb-step__text">{s.body}</p>
              {s.extra}
            </div>
          </li>
        ))}
      </ol>

      <div className="onb__actions">
        {!hasEnrollments && (
          <Link to="/courses" className="c-btn c-btn--primary">
            <BookOpen size={18} aria-hidden /> Kurs tanlash
          </Link>
        )}
        <Button variant={hasEnrollments ? "primary" : "ghost"} onClick={onDismiss}>
          Tushunarli
        </Button>
      </div>
    </section>
  );
}
