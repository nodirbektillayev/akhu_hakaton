/* Pure helpers for the community chat: safe text rendering, dates, colors. */
import type { ReactNode } from "react";

const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;
const TRAILING_PUNCT = /[.,!?;:)\]}»"']+$/;

/** Plain text with http(s) links turned into safe anchors. Newlines are kept by CSS (pre-wrap). */
export function Linkified({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    const start = match.index ?? 0;
    let raw = match[0];
    const trail = raw.match(TRAILING_PUNCT)?.[0] ?? "";
    // Keep a closing paren that belongs to the URL, e.g. wiki links "Foo_(bar)".
    if (trail && !(trail === ")" && raw.includes("("))) raw = raw.slice(0, raw.length - trail.length);
    let href: string | null = null;
    try {
      const u = new URL(raw);
      if (u.protocol === "http:" || u.protocol === "https:") href = u.href;
    } catch {
      href = null;
    }
    if (!href) continue;
    if (start > last) out.push(text.slice(last, start));
    out.push(
      <a key={start} href={href} target="_blank" rel="noopener noreferrer" className="chat-link">
        {raw}
      </a>,
    );
    last = start + raw.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

/* ---------------- dates ---------------- */
const MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];
const pad = (n: number) => String(n).padStart(2, "0");

export const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

function daysAgo(d: Date, now = new Date()): number {
  const a = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((b - a) / 86_400_000);
}

export const formatTime = (iso: string) => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Date separator label: "Bugun", "Kecha", "12-noyabr", "12-noyabr, 2025". */
export function formatDay(iso: string): string {
  const d = new Date(iso);
  const ago = daysAgo(d);
  if (ago === 0) return "Bugun";
  if (ago === 1) return "Kecha";
  const label = `${d.getDate()}-${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === new Date().getFullYear() ? label : `${label}, ${d.getFullYear()}`;
}

/** Compact time for the channel list: "14:05", "Kecha", "12-noy", "12.11.2025". */
export function formatListTime(iso: string): string {
  const d = new Date(iso);
  const ago = daysAgo(d);
  if (ago === 0) return formatTime(iso);
  if (ago === 1) return "Kecha";
  if (d.getFullYear() === new Date().getFullYear()) return `${d.getDate()}-${MONTHS[d.getMonth()].slice(0, 3)}`;
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
}

export function formatFull(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate()}-${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${formatTime(iso)}`;
}

/* ---------------- per-user name color (tokens only, readable in both themes) ---------------- */
/** Rank hues are too light for 12px text on the white bubble, so they are pulled 25% toward the
 *  bubble's text color: darker in light mode, lighter in dark mode. All >= 4.9:1 on
 *  --chat-bubble-other in both themes (diamond 5.5/7.9, platinum 5.0/9.3, bronze 5.5/7.3). */
const inkOf = (token: string) => `color-mix(in srgb, var(${token}) 75%, var(--chat-bubble-other-text))`;
const NAME_COLORS = [
  "var(--color-primary-ink)",
  "var(--color-success-ink)",
  "var(--color-streak-ink)",
  inkOf("--rank-diamond"),
  "var(--color-danger-ink)",
  inkOf("--rank-platinum"),
  "var(--color-coin-ink)",
  inkOf("--rank-bronze"),
];
export const nameColor = (userId: number) => NAME_COLORS[Math.abs(userId) % NAME_COLORS.length];

/** One-line preview of possibly multi-line text. */
export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
