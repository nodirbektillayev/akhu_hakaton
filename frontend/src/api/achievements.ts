import { formatUzDate } from "../lib/date";
import { api } from "./client";

/* Achievements + notifications (backend: src/modules/achievements). */

export type AchievementTier = "bronze" | "silver" | "gold" | "platinum" | "diamond";

export interface Achievement {
  code: string;
  title: string;
  description: string;
  /** lucide-react icon name (PascalCase). */
  icon: string;
  reward: number;
  tier: AchievementTier;
  unlocked: boolean;
  unlockedAt: string | null;
  progress?: { current: number; target: number };
}

export interface AchievementsResponse {
  achievements: Achievement[];
  unlockedCount: number;
  total: number;
}

export interface AppNotification {
  id: number;
  /** "achievement", ... */
  kind: string;
  title: string;
  body: string;
  /** In-app path to open, e.g. "/achievements". */
  link: string | null;
  createdAt: string;
  readAt: string | null;
}

export interface NotificationsResponse {
  notifications: AppNotification[];
  unreadCount: number;
  hasMore: boolean;
}

export const fetchAchievements = (signal?: AbortSignal) => api<AchievementsResponse>("/achievements", { signal });

export function fetchNotifications(opts: { limit?: number; before?: number; signal?: AbortSignal } = {}) {
  const q = new URLSearchParams();
  if (opts.limit) q.set("limit", String(opts.limit));
  if (opts.before) q.set("before", String(opts.before));
  const qs = q.toString();
  return api<NotificationsResponse>(`/notifications${qs ? `?${qs}` : ""}`, { signal: opts.signal });
}

/** Mark the given notifications read; omit ids to mark all. */
export const markNotificationsRead = (ids?: number[]) =>
  api<{ unreadCount: number }>("/notifications/read", { method: "POST", body: ids ? { ids } : {} });

export const TIER_LABELS: Record<AchievementTier, string> = {
  bronze: "Bronza",
  silver: "Kumush",
  gold: "Oltin",
  platinum: "Platina",
  diamond: "Olmos",
};

/** "5 daqiqa oldin" style relative time (Uzbek). */
export function timeAgo(iso: string, now: number = Date.now()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "hozirgina";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} daqiqa oldin`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} soat oldin`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d} kun oldin`;
  return formatUzDate(t, new Date(t).getFullYear() !== new Date(now).getFullYear());
}
