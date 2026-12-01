// Battle (bot duel) + video-watched API. Contract agreed with the backend agent.
import { api, ApiError } from "./client";
import type { CourseCard, TopicDetail } from "./types";

export type Difficulty = "easy" | "medium" | "hard";
export type BattleOutcome = "win" | "lose" | "draw";

/** Extra fields the topic detail endpoint returns for the video + battle flow. */
export interface TopicBattleInfo {
  unlocked: boolean;
  wins: number;
  bestOutcome: BattleOutcome | null;
}

export type TopicDetailV2 = TopicDetail & {
  /** YouTube video id; null means play `videoUrl` with a <video> element. */
  videoId: string | null;
  videoWatched: boolean;
  battle: TopicBattleInfo;
};

export interface BattleQuestion {
  index: number;
  question: string;
  options: string[];
  /** Milliseconds after the question is issued when the bot "answers" (cosmetic). */
  botAnswersAtMs: number;
  /**
   * Optional: how long the server's clock for this question has been running when the
   * response was built (server now - question_issued_at). Negative when the server issued
   * the question for a moment in the future (after the round-result display). When present
   * the client anchors its countdown, the bot chip and the auto-timeout to it.
   */
  elapsedMs?: number;
}

export interface BattleRound {
  index: number;
  userAnswer: number | null;
  userCorrect: boolean;
  userTimeMs: number;
  userPoints: number;
  botCorrect: boolean;
  botTimeMs: number;
  botPoints: number;
}

export interface BattleReviewItem {
  question: string;
  options: string[];
  chosen: number | null;
  correctIndex: number;
  explanation: string;
}

export interface BattleResult {
  outcome: BattleOutcome;
  correctCount: number;
  total: number;
  passed: boolean;
  coinsAwarded: number;
  topicCompleted: boolean;
  courseProgressPercent: number;
  /** Only present when the user answered enough questions correctly. */
  review: BattleReviewItem[] | null;
  retryAfterSeconds: number | null;
}

export interface BattleState {
  id: number | string;
  topicId: number;
  status: "active" | "finished" | "abandoned";
  difficulty: Difficulty;
  bot: { name: string; difficulty: Difficulty };
  totalQuestions: number;
  timePerQuestionSec: number;
  /** Optional server value for ROUND_RESULT_MS; the client falls back to its own constant. */
  roundResultMs?: number;
  score: { user: number; bot: number };
  currentIndex: number;
  question: BattleQuestion | null;
  rounds: BattleRound[];
  result: BattleResult | null;
}

/**
 * How long the client shows a round result before moving to the next question.
 * Keep in sync with the backend (it should start the next question's clock this much later).
 */
export const ROUND_RESULT_MS = 1500;

export interface CoursesResponse {
  enrolled: CourseCard[];
  all: CourseCard[];
}

export const battleApi = {
  start: (topicId: number, difficulty: Difficulty) =>
    api<{ battle: BattleState }>(`/topics/${topicId}/battles`, { method: "POST", body: { difficulty } }),
  get: (battleId: BattleState["id"]) => api<{ battle: BattleState }>(`/battles/${battleId}`),
  answer: (battleId: BattleState["id"], index: number, answer: number | null) =>
    api<{ round: BattleRound; battle: BattleState }>(`/battles/${battleId}/answer`, {
      method: "POST",
      body: { index, answer },
    }),
  markWatched: (topicId: number) =>
    api<{ videoWatched: boolean }>(`/topics/${topicId}/watched`, { method: "POST", body: {} }),
};

/** Reads a numeric field from ApiError.details (e.g. retryAfterSeconds). */
export function detailNumber(err: unknown, key: string): number | null {
  if (!(err instanceof ApiError) || !err.details || typeof err.details !== "object") return null;
  const v = (err.details as Record<string, unknown>)[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Coins for a win per difficulty (UI hint only; the server decides). */
export const BOT_PRESETS: Array<{ value: Difficulty; name: string; reward: number; blurb: string }> = [
  { value: "easy", name: "Rookie Bot", reward: 2, blurb: "Sekin o'ylaydi, ba'zan xato qiladi" },
  { value: "medium", name: "Pro Bot", reward: 4, blurb: "Tez va ancha aniq" },
  { value: "hard", name: "Master Bot", reward: 6, blurb: "Deyarli xato qilmaydi" },
];
export const FIRST_PASS_REWARD = 5;

/** 754 -> "12:34" */
export function mmss(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
