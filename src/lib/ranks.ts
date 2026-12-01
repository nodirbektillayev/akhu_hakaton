export interface RankDef {
  key: "bronze" | "silver" | "gold" | "platinum" | "diamond";
  name: string;
  minCoins: number;
}

/** Bronzadan Olmosgacha — thresholds are on lifetime earned coins. */
export const RANKS: readonly RankDef[] = [
  { key: "bronze", name: "Bronza", minCoins: 0 },
  { key: "silver", name: "Kumush", minCoins: 100 },
  { key: "gold", name: "Oltin", minCoins: 300 },
  { key: "platinum", name: "Platina", minCoins: 700 },
  { key: "diamond", name: "Olmos", minCoins: 1500 },
];

export interface RankInfo {
  key: RankDef["key"];
  name: string;
  minCoins: number;
  next: { key: RankDef["key"]; name: string; minCoins: number; coinsNeeded: number } | null;
  /** Progress towards the next rank, 0..100 (100 at max rank). */
  progressPercent: number;
}

export function getRank(coins: number): RankInfo {
  const safe = Math.max(0, Math.floor(coins));
  let idx = 0;
  for (let i = 0; i < RANKS.length; i++) if (safe >= RANKS[i].minCoins) idx = i;
  const cur = RANKS[idx];
  const nxt = RANKS[idx + 1];
  if (!nxt) {
    return { key: cur.key, name: cur.name, minCoins: cur.minCoins, next: null, progressPercent: 100 };
  }
  const span = nxt.minCoins - cur.minCoins;
  return {
    key: cur.key,
    name: cur.name,
    minCoins: cur.minCoins,
    next: { key: nxt.key, name: nxt.name, minCoins: nxt.minCoins, coinsNeeded: nxt.minCoins - safe },
    progressPercent: Math.floor(((safe - cur.minCoins) / span) * 100),
  };
}
