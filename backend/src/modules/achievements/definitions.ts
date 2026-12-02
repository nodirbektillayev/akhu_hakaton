import { RANKS } from "../../lib/ranks.ts";

/** Visual tier of an achievement; reuses the rank color families on the frontend. */
export type AchievementTier = "bronze" | "silver" | "gold" | "platinum" | "diamond";

export const TIERS: readonly AchievementTier[] = ["bronze", "silver", "gold", "platinum", "diamond"];

export type AchievementCode =
  | "first_battle_win"
  | "battle_master"
  | "perfect_battle"
  | "streak_3"
  | "streak_7"
  | "streak_30"
  | "first_topic"
  | "course_complete"
  | "first_message"
  | "rank_silver"
  | "rank_gold"
  | "rank_platinum"
  | "rank_diamond"
  | "early_bird";

export interface AchievementDef {
  code: AchievementCode;
  title: string;
  description: string;
  /** lucide-react icon name (PascalCase), resolved on the frontend. */
  icon: string;
  /** Coins paid once on unlock. */
  reward: number;
  tier: AchievementTier;
}

/** Daily goal reached before this hour (Asia/Tashkent) unlocks "early_bird". */
export const EARLY_BIRD_HOUR = 9;
/** A battle counts as perfect with every answer correct and at least this many questions. */
export const PERFECT_BATTLE_MIN_QUESTIONS = 5;

const rankMin = (key: string) => RANKS.find((r) => r.key === key)?.minCoins ?? 0;

/** Rank achievements and the lifetime-coin threshold that unlocks each. */
export const RANK_ACHIEVEMENTS: ReadonlyArray<{ code: AchievementCode; minCoins: number }> = [
  { code: "rank_silver", minCoins: rankMin("silver") },
  { code: "rank_gold", minCoins: rankMin("gold") },
  { code: "rank_platinum", minCoins: rankMin("platinum") },
  { code: "rank_diamond", minCoins: rankMin("diamond") },
];

/** Streak achievements and the streak length (days) that unlocks each. */
export const STREAK_ACHIEVEMENTS: ReadonlyArray<{ code: AchievementCode; days: number }> = [
  { code: "streak_3", days: 3 },
  { code: "streak_7", days: 7 },
  { code: "streak_30", days: 30 },
];

/** Display order (grouped by tier on the frontend). */
export const ACHIEVEMENTS: readonly AchievementDef[] = [
  {
    code: "first_topic",
    title: "Birinchi qadam",
    description: "Birinchi mavzuni muvaffaqiyatli tugating",
    icon: "BookOpenCheck",
    reward: 5,
    tier: "bronze",
  },
  {
    code: "first_battle_win",
    title: "Birinchi g'alaba",
    description: "Battleda botni birinchi marta yenging",
    icon: "Swords",
    reward: 10,
    tier: "bronze",
  },
  {
    code: "first_message",
    title: "Salom, hamjamiyat!",
    description: "Kurs hamjamiyatiga birinchi xabaringizni yozing",
    icon: "MessageCircle",
    reward: 5,
    tier: "bronze",
  },
  {
    code: "streak_3",
    title: "3 kunlik streak",
    description: "Kunlik maqsadni 3 kun ketma-ket bajaring",
    icon: "Flame",
    reward: 10,
    tier: "bronze",
  },
  {
    code: "perfect_battle",
    title: "Mukammal natija",
    description: "Battleda 5 ta savolning barchasiga to'g'ri javob bering",
    icon: "Target",
    reward: 15,
    tier: "silver",
  },
  {
    code: "early_bird",
    title: "Erta qush",
    description: "Kunlik maqsadni soat 09:00 dan oldin bajaring",
    icon: "Sunrise",
    reward: 15,
    tier: "silver",
  },
  {
    code: "rank_silver",
    title: "Kumush daraja",
    description: "Kumush darajaga yeting (100 coin)",
    icon: "Medal",
    reward: 10,
    tier: "silver",
  },
  {
    code: "streak_7",
    title: "Haftalik streak",
    description: "Kunlik maqsadni 7 kun ketma-ket bajaring",
    icon: "Flame",
    reward: 25,
    tier: "gold",
  },
  {
    code: "battle_master",
    title: "Battle ustasi",
    description: "Qiyin darajadagi battleda g'alaba qozoning",
    icon: "Crown",
    reward: 25,
    tier: "gold",
  },
  {
    code: "course_complete",
    title: "Kurs bitiruvchisi",
    description: "Kursning barcha mavzularini tugating",
    icon: "GraduationCap",
    reward: 50,
    tier: "gold",
  },
  {
    code: "rank_gold",
    title: "Oltin daraja",
    description: "Oltin darajaga yeting (300 coin)",
    icon: "Medal",
    reward: 20,
    tier: "gold",
  },
  {
    code: "rank_platinum",
    title: "Platina daraja",
    description: "Platina darajaga yeting (700 coin)",
    icon: "Gem",
    reward: 30,
    tier: "platinum",
  },
  {
    code: "streak_30",
    title: "Oylik streak",
    description: "Kunlik maqsadni 30 kun ketma-ket bajaring",
    icon: "Flame",
    reward: 50,
    tier: "diamond",
  },
  {
    code: "rank_diamond",
    title: "Olmos daraja",
    description: "Olmos darajaga yeting (1500 coin)",
    icon: "Gem",
    reward: 50,
    tier: "diamond",
  },
];

const BY_CODE = new Map<string, AchievementDef>(ACHIEVEMENTS.map((a) => [a.code, a]));

export function getAchievementDef(code: string): AchievementDef | undefined {
  return BY_CODE.get(code);
}
