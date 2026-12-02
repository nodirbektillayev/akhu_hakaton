import { api, ApiError } from "./client";

/** The recipient's own certificate (POST/GET /api/courses/:courseId/certificate). */
export interface Certificate {
  code: string;
  issuedAt: string;
  course: { id: number; title: string };
  recipient: { displayName: string };
  /** Path of the public verify page, e.g. "/verify/ABCD…". */
  verifyUrl: string;
}

/** Public view (GET /api/certificates/:code): no ids, no email. */
export interface PublicCertificate {
  code: string;
  issuedAt: string;
  course: { title: string };
  recipient: { displayName: string };
}

export interface CertificateProgress {
  completedTopics: number;
  topicCount: number;
}

export const certificatesApi = {
  /** Issue (idempotent) or fetch the user's certificate. Throws ApiError 403 COURSE_NOT_COMPLETED. */
  issue: (courseId: number | string, signal?: AbortSignal) =>
    api<{ certificate: Certificate }>(`/courses/${courseId}/certificate`, { method: "POST", signal }),
  get: (courseId: number | string, signal?: AbortSignal) =>
    api<{ certificate: Certificate }>(`/courses/${courseId}/certificate`, { signal }),
  verify: (code: string, signal?: AbortSignal) =>
    api<{ valid: true; certificate: PublicCertificate }>(`/certificates/${encodeURIComponent(code)}`, { signal }),
};

/** Progress counts from a COURSE_NOT_COMPLETED error, or null for any other error. */
export function notCompletedProgress(err: unknown): CertificateProgress | null {
  if (!(err instanceof ApiError) || err.code !== "COURSE_NOT_COMPLETED") return null;
  const d = err.details as Partial<CertificateProgress> | undefined;
  return {
    completedTopics: typeof d?.completedTopics === "number" ? d.completedTopics : 0,
    topicCount: typeof d?.topicCount === "number" ? d.topicCount : 0,
  };
}

const MONTHS_UZ = [
  "yanvar",
  "fevral",
  "mart",
  "aprel",
  "may",
  "iyun",
  "iyul",
  "avgust",
  "sentabr",
  "oktabr",
  "noyabr",
  "dekabr",
];

/** "2026-yil 2-dekabr" in Tashkent time (Intl's uz-Latn month names vary between browsers). */
export function formatIssueDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tashkent",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return `${get("year")}-yil ${get("day")}-${MONTHS_UZ[get("month") - 1]}`;
}

/** "ABCD-EFGH-JKLM" for display; the API accepts both forms. */
export function groupCode(code: string): string {
  return code.match(/.{1,4}/g)?.join("-") ?? code;
}

/** Absolute verify URL for sharing (origin of the current page + /verify/<code>). */
export function absoluteVerifyUrl(code: string): string {
  return `${window.location.origin}/verify/${code}`;
}
