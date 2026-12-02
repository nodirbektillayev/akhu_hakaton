// Shapes returned by the backend (d:\hakaton\src). Keep in sync with the API.

export type RankKey = "bronze" | "silver" | "gold" | "platinum" | "diamond";

export interface RankInfo {
  key: RankKey;
  name: string;
  minCoins: number;
  next: { key: RankKey; name: string; minCoins: number; coinsNeeded: number } | null;
  progressPercent: number;
}

export interface User {
  id: number;
  username: string;
  email: string;
  displayName: string;
  coins: number;
  rank: RankInfo;
  createdAt: string;
  /** Spendable coins (coins minus shop spending). `coins` is lifetime-earned and drives rank. */
  balance?: number;
  /** "admin" can manage courses (/admin). Missing on older servers = "user". */
  role?: "user" | "admin";
}

export interface AuthResponse {
  token: string;
  user: User;
}

/* ---- Courses ---- */
export interface CourseCard {
  id: number;
  slug: string;
  title: string;
  description: string;
  level: string;
  coverUrl: string | null;
  topicCount: number;
  totalDurationSec: number;
  studentsCount: number;
  enrolled: boolean;
  completedTopics: number;
  progressPercent: number;
}

export interface TopicListItem {
  id: number;
  position: number;
  title: string;
  durationSec: number;
  completed: boolean;
  bestScore: number | null;
}

export interface CourseDetail extends CourseCard {
  topics: TopicListItem[];
}

export interface TopicDetail {
  id: number;
  courseId: number;
  position: number;
  title: string;
  /** YouTube embed/watch URL or direct video file URL. */
  videoUrl: string;
  /** Short text explanation shown under the video. */
  summary: string;
  durationSec: number;
  completed: boolean;
  bestScore: number | null;
  prevTopicId: number | null;
  nextTopicId: number | null;
}

/* ---- Gamification ---- */
export interface HeartbeatResponse {
  creditedSeconds: number;
  todaySeconds: number;
  goalSeconds: number;
  goalReached: boolean;
  justReachedGoal: boolean;
  coinsAwarded: number;
  streak: { current: number; longest: number };
  coins: number;
  rank: RankInfo;
}

export interface EnrolledCourseProgress {
  id: number;
  slug: string;
  title: string;
  coverUrl: string | null;
  topicCount: number;
  completedTopics: number;
  progressPercent: number;
  enrolledAt: string;
}

export interface WeeklyStats {
  days: Array<{ day: string; activeSeconds: number; coinsEarned: number }>;
  totals: { activeSeconds: number; coinsEarned: number };
  previousWeek: { activeSeconds: number; coinsEarned: number };
  growthPercent: { activeSeconds: number | null; coinsEarned: number | null };
}

export interface LeaderboardEntry {
  position: number;
  userId: number;
  username: string;
  displayName: string;
  coins: number;
  rank: { key: RankKey; name: string };
}

export interface Leaderboard {
  entries: LeaderboardEntry[];
  me: { position: number; coins: number; rank: RankInfo };
}

export interface Dashboard {
  user: { id: number; username: string; displayName: string; coins: number; rank: RankInfo };
  streak: {
    current: number;
    longest: number;
    todaySeconds: number;
    goalSeconds: number;
    goalReached: boolean;
    remainingSeconds: number;
  };
  enrolledCourses: EnrolledCourseProgress[];
  weeklyStats: WeeklyStats;
  leaderboard: { top: LeaderboardEntry[]; me: Leaderboard["me"] };
}

export interface RankDef {
  key: RankKey;
  name: string;
  minCoins: number;
}

/* ---- Community ---- */
export interface ChatAuthor {
  id: number;
  username: string;
  displayName: string;
}

export interface ChatMessage {
  id: number;
  channelId: number;
  body: string | null;
  deleted: boolean;
  author: ChatAuthor;
  replyTo: {
    id: number;
    body: string | null;
    deleted: boolean;
    author: { id: number; displayName: string };
  } | null;
  createdAt: string;
  editedAt: string | null;
}

export interface Channel {
  id: number;
  name: string;
  description: string;
  position: number;
  messageCount: number;
  lastMessage: {
    id: number;
    body: string;
    createdAt: string;
    author: { id: number; displayName: string };
  } | null;
}
