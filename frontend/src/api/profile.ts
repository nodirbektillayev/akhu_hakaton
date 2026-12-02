// Profile API (backend: backend/src/modules/profile).
import { api } from "./client";
import type { RankInfo, User } from "./types";

export interface ProfileUser extends User {
  /** False for Google-only accounts (no password set yet). */
  hasPassword: boolean;
  googleLinked: boolean;
}

export interface ProfileStats {
  coursesEnrolled: number;
  /** Enrolled courses with every topic completed. */
  coursesCompleted: number;
  topicsCompleted: number;
  battlesPlayed: number;
  battlesWon: number;
  totalActiveSeconds: number;
  currentStreak: number;
  longestStreak: number;
  coins: number;
  rank: RankInfo;
  memberSince: string;
}

export interface Profile {
  user: ProfileUser;
  stats: ProfileStats;
}

/** Password change / logout-all: the old tokens are revoked, `token` replaces this device's one. */
export interface SessionRenewal {
  token: string;
  user: ProfileUser;
}

export const PROFILE_PATH = "/profile";

export function updateDisplayName(displayName: string): Promise<{ user: ProfileUser }> {
  return api<{ user: ProfileUser }>(PROFILE_PATH, { method: "PATCH", body: { displayName } });
}

export function changePassword(input: { currentPassword?: string; newPassword: string }): Promise<SessionRenewal> {
  return api<SessionRenewal>("/profile/password", { method: "POST", body: input });
}

export function logoutAllDevices(): Promise<SessionRenewal> {
  return api<SessionRenewal>("/profile/logout-all", { method: "POST" });
}

/** Mirrors the backend rule: 8+ characters, at most 72 UTF-8 bytes (bcrypt limit). */
export function passwordError(password: string): string | undefined {
  if (password.length < 8) return "Kamida 8 belgi";
  if (new TextEncoder().encode(password).length > 72) return "Parol juda uzun (ko'pi bilan 72 bayt)";
  return undefined;
}
