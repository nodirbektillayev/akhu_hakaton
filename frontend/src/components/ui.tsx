/* Bilim design system — React components. Styles live in styles/components.css. */
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { AlertCircle, CheckCircle2, Coins, Flame, Gem, Info, Medal, X } from "lucide-react";
import type { RankKey } from "../api/types";

const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");

/* ---------------- Button ---------------- */
export type ButtonVariant = "primary" | "secondary" | "soft" | "ghost" | "danger";
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  loading?: boolean;
  icon?: ReactNode;
  block?: boolean;
  /** Square icon-only button: provide aria-label. */
  iconOnly?: boolean;
}
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading, icon, block, iconOnly, className, children, disabled, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx(
        "c-btn",
        `c-btn--${variant}`,
        size !== "md" && `c-btn--${size}`,
        block && "c-btn--block",
        iconOnly && "c-btn--icon",
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <span className="c-spinner" aria-hidden /> : icon}
      {children}
    </button>
  );
});

export function Spinner({ label = "Yuklanmoqda" }: { label?: string }) {
  return (
    <span role="status" style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-2)" }}>
      <span className="c-spinner" aria-hidden />
      <span className="sr-only">{label}</span>
    </span>
  );
}

/* ---------------- Card ---------------- */
export function Card({
  children,
  className,
  pad = true,
  interactive,
  as: Tag = "section",
  ...rest
}: {
  children: ReactNode;
  className?: string;
  pad?: boolean;
  interactive?: boolean;
  as?: "section" | "div" | "article" | "aside";
} & Record<string, unknown>) {
  return (
    <Tag className={cx("c-card", pad && "c-card--pad", interactive && "c-card--interactive", className)} {...rest}>
      {children}
    </Tag>
  );
}

export function CardHeader({ title, icon, action }: { title: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  return (
    <div className="c-card__header">
      <h2 className="c-card__title">
        {icon}
        {title}
      </h2>
      {action}
    </div>
  );
}

/* ---------------- Badge ---------------- */
export type BadgeTone = "neutral" | "primary" | "success" | "warning" | "danger" | "coin" | "streak";
export function Badge({
  tone = "neutral",
  size = "md",
  icon,
  children,
  title,
}: {
  tone?: BadgeTone;
  size?: "md" | "lg";
  icon?: ReactNode;
  children: ReactNode;
  title?: string;
}) {
  return (
    <span className={cx("c-badge", tone !== "neutral" && `c-badge--${tone}`, size === "lg" && "c-badge--lg")} title={title}>
      {icon}
      {children}
    </span>
  );
}

export function CoinPill({ value, size = "md" }: { value: number; size?: "md" | "lg" }) {
  return (
    <Badge tone="coin" size={size} icon={<Coins size={size === "lg" ? 16 : 14} aria-hidden />} title="Coinlar">
      <span className="tabular">{value.toLocaleString("uz-UZ")}</span>
      <span className="sr-only"> coin</span>
    </Badge>
  );
}

export function StreakPill({ days, size = "md" }: { days: number; size?: "md" | "lg" }) {
  return (
    <Badge tone="streak" size={size} icon={<Flame size={size === "lg" ? 16 : 14} aria-hidden />} title="Kunlik streak">
      <span className="tabular">{days}</span>
      <span>kun</span>
    </Badge>
  );
}

/* ---------------- Rank ---------------- */
export function RankIcon({ rank, size = 18 }: { rank: RankKey; size?: number }) {
  const Icon = rank === "platinum" || rank === "diamond" ? Gem : Medal;
  return (
    <span className={`c-rank c-rank--${rank}`} style={{ display: "inline-flex" }}>
      <Icon className="c-rank-badge__gem" width={size} height={size} aria-hidden />
    </span>
  );
}

export function RankBadge({ rank, size = "md" }: { rank: { key: RankKey; name: string }; size?: "md" | "lg" }) {
  const Icon = rank.key === "platinum" || rank.key === "diamond" ? Gem : Medal;
  return (
    <span className={cx("c-rank", `c-rank--${rank.key}`, "c-rank-badge", size === "lg" && "c-rank-badge--lg")}>
      <Icon className="c-rank-badge__gem" aria-hidden />
      {rank.name}
    </span>
  );
}

/* ---------------- Progress ---------------- */
export function ProgressBar({
  value,
  tone = "primary",
  size = "md",
  label,
  className,
}: {
  value: number;
  tone?: "primary" | "success" | "coin" | "streak" | "rank";
  size?: "sm" | "md" | "lg";
  /** Accessible label, e.g. "Kurs progressi". */
  label: string;
  className?: string;
}) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div
      className={cx("c-progress", tone !== "primary" && `c-progress--${tone}`, size !== "md" && `c-progress--${size}`, className)}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={v}
    >
      <div className="c-progress__fill" style={{ width: `${v}%` }} />
    </div>
  );
}

export function ProgressRing({
  value,
  size = 72,
  stroke = 8,
  color,
  label,
  children,
}: {
  value: number;
  size?: number;
  stroke?: number;
  /** CSS color, normally a token: "var(--color-streak)". */
  color?: string;
  label: string;
  children?: ReactNode;
}) {
  const v = Math.max(0, Math.min(100, value));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div
      className="c-ring"
      style={{ width: size, height: size, ["--ring-color" as string]: color }}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v)}
    >
      <svg width={size} height={size} aria-hidden>
        <circle className="c-ring__track" cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} />
        <circle
          className="c-ring__value"
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - v / 100)}
        />
      </svg>
      <div className="c-ring__label">{children}</div>
    </div>
  );
}

/* ---------------- Avatar ---------------- */
/** Number of --avatar-N tokens in tokens.css. */
const AVATAR_TOKENS = 8;
export function Avatar({ name, id, size = "md" }: { name: string; id: number; size?: "sm" | "md" | "lg" }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join("");
  return (
    <span
      className={cx("c-avatar", size !== "md" && `c-avatar--${size}`)}
      style={{ ["--avatar-bg" as string]: `var(--avatar-${(Math.abs(id) % AVATAR_TOKENS) + 1})` }}
      aria-hidden
    >
      {initials || "?"}
    </span>
  );
}

/* ---------------- Form ---------------- */
export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: (props: { id: string; "aria-invalid"?: boolean; "aria-describedby"?: string }) => ReactNode;
}) {
  const id = useId();
  const descId = error || hint ? `${id}-desc` : undefined;
  return (
    <div className="c-field">
      <label className="c-field__label" htmlFor={id}>
        {label}
      </label>
      {children({ id, "aria-invalid": error ? true : undefined, "aria-describedby": descId })}
      {error ? (
        <span id={descId} className="c-field__error">
          {error}
        </span>
      ) : hint ? (
        <span id={descId} className="c-field__hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref,
) {
  return <input ref={ref} className={cx("c-input", className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, ...rest },
  ref,
) {
  return <textarea ref={ref} className={cx("c-input", className)} {...rest} />;
});

/* ---------------- Feedback ---------------- */
export function Skeleton({ width = "100%", height = 16, radius }: { width?: number | string; height?: number | string; radius?: number }) {
  return <span className="c-skeleton" style={{ width, height, borderRadius: radius }} aria-hidden />;
}

export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="c-empty">
      <div className="c-empty__icon" aria-hidden>
        {icon}
      </div>
      <p className="c-empty__title">{title}</p>
      {children && <p>{children}</p>}
      {action && <div style={{ marginTop: "var(--space-2)" }}>{action}</div>}
    </div>
  );
}

export function Alert({ tone = "info", children }: { tone?: "info" | "success" | "warning" | "danger"; children: ReactNode }) {
  const Icon = tone === "success" ? CheckCircle2 : tone === "info" ? Info : AlertCircle;
  return (
    <div className={`c-alert c-alert--${tone}`} role={tone === "danger" ? "alert" : "status"}>
      <Icon size={16} aria-hidden />
      <div>{children}</div>
    </div>
  );
}

export function StatTile({
  icon,
  label,
  value,
  meta,
  tone = "primary",
  rank,
  children,
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  meta?: ReactNode;
  tone?: "primary" | "coin" | "streak" | "rank";
  /** Required when tone="rank". */
  rank?: RankKey;
  children?: ReactNode;
}) {
  return (
    <Card pad={false} className={cx(tone === "rank" && rank && `c-rank c-rank--${rank}`)}>
      <div className={cx("c-stat", tone !== "primary" && `c-stat--${tone}`)}>
        <div className="c-stat__icon" aria-hidden>
          {icon}
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="c-stat__label">{label}</div>
          <div className="c-stat__value">{value}</div>
          {meta && <div className="c-stat__meta">{meta}</div>}
          {children}
        </div>
      </div>
    </Card>
  );
}

/* ---------------- Tabs (button tabs; for route tabs use NavLink with className "c-tab") ---------------- */
export function Tabs<T extends string>({
  value,
  onChange,
  items,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  items: Array<{ value: T; label: ReactNode }>;
  label: string;
}) {
  return (
    <div className="c-tabs" role="tablist" aria-label={label}>
      {items.map((it) => (
        <button
          key={it.value}
          type="button"
          role="tab"
          className="c-tab"
          aria-selected={value === it.value}
          onClick={() => onChange(it.value)}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

/* ---------------- Confirm dialog (native <dialog>: focus trap + Esc for free) ---------------- */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel = "Tasdiqlash",
  cancelLabel = "Bekor qilish",
  danger,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="c-dialog" onClose={onClose} aria-labelledby="confirm-title">
      <div className="c-dialog__body">
        <h2 id="confirm-title">{title}</h2>
        {children && <div className="muted">{children}</div>}
      </div>
      <div className="c-dialog__actions">
        <Button variant="secondary" onClick={onClose}>
          {cancelLabel}
        </Button>
        <Button variant={danger ? "danger" : "primary"} onClick={onConfirm} autoFocus>
          {confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}

/* ---------------- Toasts ---------------- */
export type ToastTone = "info" | "success" | "danger" | "coin" | "streak";
interface ToastItem {
  id: number;
  tone: ToastTone;
  title: string;
  body?: string;
}
const ToastCtx = createContext<(t: Omit<ToastItem, "id">) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (t: Omit<ToastItem, "id">) => {
      const id = nextId.current++;
      setItems((xs) => [...xs.slice(-3), { ...t, id }]);
      window.setTimeout(() => dismiss(id), 5000);
    },
    [dismiss],
  );
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="c-toasts" role="region" aria-label="Bildirishnomalar" aria-live="polite">
        {items.map((t) => {
          const Icon =
            t.tone === "coin" ? Coins : t.tone === "streak" ? Flame : t.tone === "success" ? CheckCircle2 : t.tone === "danger" ? AlertCircle : Info;
          return (
            <div key={t.id} className={`c-toast c-toast--${t.tone}`}>
              <span className="c-toast__icon" aria-hidden>
                <Icon size={18} />
              </span>
              <div style={{ flex: 1 }}>
                <div className="c-toast__title">{t.title}</div>
                {t.body && <div className="c-toast__body">{t.body}</div>}
              </div>
              <Button variant="ghost" size="sm" iconOnly aria-label="Yopish" onClick={() => dismiss(t.id)}>
                <X size={14} />
              </Button>
            </div>
          );
        })}
      </div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);

export { cx };
