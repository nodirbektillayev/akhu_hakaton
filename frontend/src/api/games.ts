// Mini games API (backend: src/modules/games). Scores are computed by the server only.
import { api } from "./client";

export type GameKind = "memory" | "speed";
export type GameSessionStatus = "active" | "finished" | "expired" | "abandoned";

export interface GameStats {
  bestScore: number | null;
  bestToday: number | null;
  weekBest: number | null;
  playsToday: number;
  coinsToday: number;
  activeSessionId: number | null;
}

export interface GamesCourse {
  id: number;
  title: string;
  watchedTopics: number;
  /** Topics whose battle is passed: the speed round only uses these. */
  passedTopics: number;
  memoryPairs: number;
  memoryAvailable: boolean;
  memoryReady: boolean;
  speedReady: boolean;
}

export interface GamesSummary {
  day: string;
  coins: { cap: number; earnedToday: number; leftToday: number; pointsPerCoin: number };
  games: Record<GameKind, GameStats>;
  courses: GamesCourse[];
  rules: { speedDurationMs: number };
}

export interface GameLeaderboardEntry {
  position: number;
  userId: number;
  username: string;
  displayName: string;
  score: number;
}

export interface GameLeaderboard {
  game: GameKind;
  period: "week";
  weekStart: string;
  weekEnd: string;
  entries: GameLeaderboardEntry[];
  me: { position: number; score: number } | null;
}

/** Reward info shared by both games' results. */
export interface GameReward {
  score: number;
  coinsAwarded: number;
  bestScore: number;
  newBest: boolean;
  coinsEarnedToday: number;
  coinsLeftToday: number;
  dailyCap: number;
}

/* ---- Xotira (memory) ---- */

export interface MemoryCard {
  id: string;
  kind: "term" | "definition";
  text: string;
}

export interface MemoryResult extends GameReward {
  pairs: number;
  mistakes: number;
  moves: number;
  timeMs: number;
}

export interface MemorySession {
  id: number;
  game: "memory";
  courseId: number;
  status: GameSessionStatus;
  startedAt: string;
  expiresAt: string;
  serverNow: string;
  elapsedMs: number;
  pairs: number;
  cards: MemoryCard[];
  /** [termCardId, definitionCardId] of every pair found so far. */
  matched: Array<[string, string]>;
  mistakes: number;
  moves: number;
  result: MemoryResult | null;
}

/* ---- Tezkor savollar (speed round) ---- */

export interface SpeedQuestion {
  index: number;
  question: string;
  options: string[];
  topicTitle: string;
}

export interface SpeedReviewItem {
  question: string;
  options: string[];
  chosen: number;
  /** null while the topic is not completed (answers unlock after winning its battle). */
  correctIndex: number | null;
  topicId: number;
  topicTitle: string;
}

export interface SpeedResult extends GameReward {
  answered: number;
  correctCount: number;
  bestStreak: number;
  review: SpeedReviewItem[];
}

export interface SpeedSession {
  id: number;
  game: "speed";
  courseId: number;
  status: GameSessionStatus;
  startedAt: string;
  serverNow: string;
  durationMs: number;
  graceMs: number;
  remainingMs: number;
  score: number;
  streak: number;
  nextMultiplier: number;
  answered: number;
  correctCount: number;
  question: SpeedQuestion | null;
  result: SpeedResult | null;
}

export interface SpeedAnswerResponse {
  accepted: boolean;
  correct: boolean;
  points: number;
  finished: boolean;
  session: SpeedSession;
}

export const gamesApi = {
  summary: (signal?: AbortSignal) => api<GamesSummary>("/games/summary", { signal }),
  leaderboard: (game: GameKind, signal?: AbortSignal) =>
    api<GameLeaderboard>(`/games/leaderboard?game=${game}&period=week`, { signal }),

  memoryStart: (courseId: number) =>
    api<{ session: MemorySession }>("/games/memory/start", { method: "POST", body: { courseId } }),
  memoryGet: (id: number) => api<{ session: MemorySession }>(`/games/memory/${id}`),
  memoryFlip: (id: number, a: string, b: string) =>
    api<{ match: boolean; finished: boolean; session: MemorySession }>(`/games/memory/${id}/flip-pair`, {
      method: "POST",
      body: { a, b },
    }),

  speedStart: (courseId: number) =>
    api<{ session: SpeedSession }>("/games/speed/start", { method: "POST", body: { courseId } }),
  speedGet: (id: number) => api<{ session: SpeedSession }>(`/games/speed/${id}`),
  speedAnswer: (id: number, index: number, answer: number) =>
    api<SpeedAnswerResponse>(`/games/speed/${id}/answer`, { method: "POST", body: { index, answer } }),
  speedFinish: (id: number) => api<{ session: SpeedSession }>(`/games/speed/${id}/finish`, { method: "POST", body: {} }),
};

export const GAME_NAMES: Record<GameKind, string> = {
  memory: "Xotira",
  speed: "Tezkor savollar",
};

/** 754000 ms -> "12:34" */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export const fmtNum = (n: number) => Math.round(n).toLocaleString("uz-UZ");
