// Live PvP duel: REST (lobby, history) + Socket.IO payload types.
// Backend: src/modules/duel/{routes,socket,service}.ts. The server is authoritative: questions
// arrive without the answer, which is only revealed in duel:round_result after the round closes.
import { api } from "./client";
import type { RankKey } from "./types";

export interface DuelPlayer {
  id: number;
  displayName: string;
  rank: { key: RankKey; name: string };
}

export interface DuelQuestion {
  matchId: string;
  round: number;
  total: number;
  question: string;
  options: string[];
  timeLimitMs: number;
  /** How long the server clock for this question had been running when it was sent. */
  elapsedMs: number;
}

export interface DuelRoundAnswer {
  userId: number;
  choice: number | null;
  correct: boolean;
  timeMs: number;
  points: number;
}

export interface DuelRoundResult {
  matchId: string;
  round: number;
  correctIndex: number;
  explanation: string;
  answers: DuelRoundAnswer[];
  scores: Array<{ userId: number; score: number }>;
  last: boolean;
  nextInMs: number | null;
}

export type DuelMode = "queue" | "challenge";

export interface DuelMatch {
  matchId: string;
  topic: { id: number; title: string; courseId: number };
  mode: DuelMode;
  you: number;
  players: Array<DuelPlayer & { score: number; correctCount: number; connected: boolean }>;
  totalRounds: number;
  timeLimitMs: number;
  revealMs: number;
  round: number;
  phase: "intro" | "question" | "reveal";
  nextInMs: number | null;
  question: DuelQuestion | null;
  myAnswer: number | null;
  answeredUserIds: number[];
  rounds: DuelRoundResult[];
}

export type DuelEndReason = "completed" | "forfeit" | "abandoned";
export type DuelCoinNote = "daily_cap" | "pair_cap" | "forfeit_early" | null;

export interface DuelFinished {
  matchId: string;
  topic: { id: number; title: string; courseId: number };
  duelId: number | null;
  reason: DuelEndReason;
  winnerId: number | null;
  forfeitUserId: number | null;
  you: number;
  players: Array<DuelPlayer & { score: number; correctCount: number; coins: number }>;
  coinsAwarded: number;
  coinNote: DuelCoinNote;
  review: Array<{
    question: string;
    options: string[];
    correctIndex: number;
    explanation: string;
    answers: Array<{ userId: number; choice: number | null; correct: boolean; points: number }>;
  }>;
}

export interface DuelInvite {
  challengeId: string;
  from: DuelPlayer;
  topic: { id: number; title: string; courseId: number };
  expiresInMs: number;
}

export interface DuelSnapshot {
  queue: { topicId: number; waitedMs: number; botOffered: boolean } | null;
  outgoing: { challengeId: string; topicId: number; to: DuelPlayer | null; expiresInMs: number } | null;
  incoming: DuelInvite[];
  match: DuelMatch | null;
}

export type DuelQueueResult =
  | { status: "waiting"; topicId: number; botOfferInMs: number; maxWaitMs: number }
  | { status: "matched"; topicId: number; matchId: string }
  | { status: "cancelled"; topicId: number };

export type DuelChallengeResult =
  | { status: "sent"; challengeId: string; to: DuelPlayer; expiresInMs: number }
  | { status: "cancelled" };

export type DuelRespondResult = { status: "accepted"; matchId: string } | { status: "declined" };

export interface ChallengeUpdate {
  challengeId: string;
  status: "declined" | "expired" | "cancelled" | "accepted";
  matchId?: string;
}

export interface OpponentStatus {
  matchId: string;
  userId: number;
  connected: boolean;
  graceMs: number | null;
}

// ---- REST ----

export interface DuelTopic {
  id: number;
  title: string;
  position: number;
  courseId: number;
  courseTitle: string;
  /** Video watched: the duel is unlocked. */
  ready: boolean;
  waiting: number;
  playing: number;
}

export interface DuelOpponent extends DuelPlayer {
  ready: boolean;
  online: boolean;
  busy: boolean;
}

export type DuelOutcome = "win" | "lose" | "draw";

export interface DuelHistoryItem {
  id: number;
  topic: { id: number; title: string; courseId: number };
  mode: DuelMode;
  opponent: { id: number; displayName: string };
  myScore: number;
  opponentScore: number;
  myCorrect: number;
  opponentCorrect: number;
  outcome: DuelOutcome;
  reason: DuelEndReason;
  forfeitedByMe: boolean;
  coins: number;
  roundsPlayed: number;
  endedAt: string;
}

export interface MyDuels {
  stats: {
    played: number;
    wins: number;
    losses: number;
    draws: number;
    rewardedWinsToday: number;
    dailyRewardCap: number;
    winCoins: number;
  };
  recent: DuelHistoryItem[];
}

export const duelApi = {
  topics: (courseId?: number | null) =>
    api<{ topics: DuelTopic[] }>(`/duels/topics${courseId ? `?course=${courseId}` : ""}`),
  opponents: (topicId: number) =>
    api<{ topic: { id: number; title: string; courseId: number }; opponents: DuelOpponent[] }>(
      `/topics/${topicId}/duels/opponents`,
    ),
  me: () => api<MyDuels>("/duels/me"),
};

/** Shown after the last round result before the final screen (the server finishes right away). */
export const LAST_REVEAL_MS = 2600;
export const DUEL_WIN_COINS = 8;

export const COIN_NOTE_TEXT: Record<Exclude<DuelCoinNote, null>, string> = {
  daily_cap: "Bugungi duel mukofotlari limiti tugadi (kuniga 5 ta g'alaba).",
  pair_cap: "Bu raqib bilan bugun 2 marta mukofot oldingiz — boshqa kursdosh bilan o'ynang.",
  forfeit_early: "Raqib erta chiqib ketdi: g'alaba hisoblandi, lekin coin berilmaydi.",
};
