import { api } from "./client";
import type { RankInfo } from "./types";

/* Daily quests, coin shop (streak freeze + avatar frames), weekly league
   (backend: src/modules/engagement). */

export type QuestTier = "easy" | "medium" | "hard";

export interface Quest {
  id: number;
  code: string;
  title: string;
  description: string;
  /** lucide icon hint (kebab-case), e.g. "clock", "swords". */
  icon: string;
  tier: QuestTier;
  target: number;
  progress: number;
  reward: number;
  completed: boolean;
  claimed: boolean;
}

export interface TodayQuests {
  day: string;
  /** Next Tashkent midnight (ISO). */
  resetsAt: string;
  quests: Quest[];
  chest: { coins: number; claimed: boolean; claimedCount: number; total: number };
  /** Spendable coins (lifetime earned minus spent). */
  balance: number;
}

export interface ClaimResult extends TodayQuests {
  coinsAwarded: number;
  chestOpened: boolean;
  lifetimeCoins: number;
  rank: RankInfo;
}

export type ShopItemKind = "streak_freeze" | "frame";

export interface ShopItem {
  id: string;
  kind: ShopItemKind;
  name: string;
  description: string;
  price: number;
  maxOwned: number;
  owned: number;
  equipped: boolean;
  blockedReason: "max_owned" | "owned" | "insufficient_coins" | null;
}

export interface ShopState {
  balance: number;
  lifetimeCoins: number;
  equippedFrame: string | null;
  items: ShopItem[];
  streakFreeze: { owned: number; max: number; recentUses: string[] };
}

export interface BuyResult {
  purchase: { id: number; itemId: string; price: number; createdAt: string };
  replayed: boolean;
  shop: ShopState;
}

export interface Cosmetics {
  equippedFrame: string | null;
  ownedFrames: string[];
  streakFreezes: number;
}

export type LeagueZone = "podium" | "promotion" | null;

export interface LeagueEntry {
  position: number;
  userId: number;
  username: string;
  displayName: string;
  frame: string | null;
  coins: number;
  zone: LeagueZone;
  isMe: boolean;
}

export interface League {
  week: { start: string; end: string; endsAt: string; daysLeft: number };
  zones: { podium: number; promotion: number };
  participants: number;
  entries: LeagueEntry[];
  me: { position: number | null; coins: number; zone: LeagueZone };
  badges: Array<{ week: string; position: number; coins: number }>;
  lastWeek: { week: string; position: number | null; coins: number; finalized: boolean };
}

export const fetchQuests = (signal?: AbortSignal) => api<TodayQuests>("/quests/today", { signal });
export const claimQuest = (id: number) => api<ClaimResult>(`/quests/${id}/claim`, { method: "POST", body: {} });
export const fetchShop = (signal?: AbortSignal) => api<ShopState>("/shop", { signal });
export const fetchCosmetics = (signal?: AbortSignal) => api<Cosmetics>("/me/cosmetics", { signal });
export const fetchLeague = (signal?: AbortSignal) => api<League>("/leagues/current", { signal });

/** A fresh id per purchase attempt: a double-click / retry with the same nonce is not charged twice. */
export function purchaseNonce(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

export const buyItem = (itemId: string, nonce: string) =>
  api<BuyResult>("/shop/buy", { method: "POST", body: { itemId, nonce } });

export const equipFrame = (itemId: string | null) => api<ShopState>("/shop/equip", { method: "POST", body: { itemId } });

export const TIER_LABELS: Record<QuestTier, string> = { easy: "Oson", medium: "O'rta", hard: "Qiyin" };
