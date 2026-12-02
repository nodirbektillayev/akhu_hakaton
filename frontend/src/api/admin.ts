import { api } from "./client";

/* Shapes returned by /api/admin (backend/src/modules/admin). Admin role required. */

export type CourseLevel = "beginner" | "intermediate" | "advanced";

export interface AdminStats {
  users: number;
  newUsersToday: number;
  activeToday: number;
  courses: number;
  publishedCourses: number;
  topics: number;
  enrollments: number;
  battlesToday: number;
  coinsIssued: number;
  coinsIssuedToday: number;
}

export interface AdminCourse {
  id: number;
  slug: string;
  title: string;
  description: string;
  level: string;
  coverUrl: string | null;
  published: boolean;
  topicCount: number;
  totalDurationSec: number;
  enrolledCount: number;
  createdAt: string;
}

export interface AdminTopic {
  id: number;
  courseId: number;
  position: number;
  title: string;
  videoUrl: string;
  videoId: string | null;
  summary: string;
  durationSec: number;
  hasFallbackQuiz: boolean;
}

export interface PlaylistItem {
  videoId: string;
  title: string;
  durationSec: number;
  alreadyInCourse: boolean;
}

export interface PlaylistPreview {
  playlistId: string;
  title: string | null;
  items: PlaylistItem[];
}

export interface CourseInput {
  title: string;
  description: string;
  level: CourseLevel;
  /** "" clears the cover. */
  coverUrl: string;
  published: boolean;
}

export interface TopicInput {
  title: string;
  /** Any YouTube link (watch, youtu.be, shorts, embed) or a bare 11-char id. */
  youtubeUrl: string;
  summary: string;
  durationSec: number;
}

export const adminApi = {
  stats: (signal?: AbortSignal) => api<{ stats: AdminStats }>("/admin/stats", { signal }),

  courses: (signal?: AbortSignal) => api<{ courses: AdminCourse[] }>("/admin/courses", { signal }),
  course: (id: number, signal?: AbortSignal) => api<{ course: AdminCourse }>(`/admin/courses/${id}`, { signal }),
  createCourse: (body: CourseInput) => api<{ course: AdminCourse }>("/admin/courses", { method: "POST", body }),
  updateCourse: (id: number, body: Partial<CourseInput>) =>
    api<{ course: AdminCourse }>(`/admin/courses/${id}`, { method: "PATCH", body }),
  deleteCourse: (id: number) => api<void>(`/admin/courses/${id}`, { method: "DELETE" }),

  topics: (courseId: number, signal?: AbortSignal) =>
    api<{ topics: AdminTopic[] }>(`/admin/courses/${courseId}/topics`, { signal }),
  createTopic: (courseId: number, body: TopicInput) =>
    api<{ topic: AdminTopic }>(`/admin/courses/${courseId}/topics`, { method: "POST", body }),
  updateTopic: (topicId: number, body: Partial<TopicInput>) =>
    api<{ topic: AdminTopic }>(`/admin/topics/${topicId}`, { method: "PATCH", body }),
  deleteTopic: (topicId: number) => api<void>(`/admin/topics/${topicId}`, { method: "DELETE" }),
  reorderTopics: (courseId: number, topicIds: number[]) =>
    api<{ topics: AdminTopic[] }>(`/admin/courses/${courseId}/topics/reorder`, { method: "POST", body: { topicIds } }),

  /** Preview only: nothing is saved until bulkCreateTopics. */
  previewPlaylist: (courseId: number, playlistUrl: string) =>
    api<{ playlist: PlaylistPreview }>(`/admin/courses/${courseId}/import-playlist`, {
      method: "POST",
      body: { playlistUrl },
    }),
  bulkCreateTopics: (courseId: number, items: Array<{ videoId: string; title: string; durationSec: number }>) =>
    api<{ created: AdminTopic[]; skipped: string[] }>(`/admin/courses/${courseId}/topics/bulk`, {
      method: "POST",
      body: { items },
    }),
};

/** "12:34" / "1:02:03" / "754" -> seconds; null when unparseable. */
export function parseDuration(input: string): number | null {
  const s = input.trim();
  if (s === "") return 0;
  if (!/^\d+(:\d{1,2}){0,2}$/.test(s)) return null;
  return s.split(":").reduce((acc, part) => acc * 60 + Number(part), 0);
}

/** 754 -> "12:34", 3723 -> "1:02:03" */
export function formatClock(totalSeconds: number): string {
  const t = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
