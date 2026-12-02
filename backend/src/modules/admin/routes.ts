import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.ts";
import { HttpError, badRequest, notFound } from "../../lib/errors.ts";
import { requireAuth } from "../../middleware/auth.ts";
import { idParam, parse } from "../../middleware/validate.ts";
import { youtubeVideoId } from "../courses/service.ts";
import { requireAdmin } from "./roles.ts";
import {
  bulkCreateTopics,
  createCourse,
  createTopic,
  deleteCourse,
  deleteTopic,
  getAdminCourse,
  getPlaylistFetcher,
  getStats,
  listAdminCourses,
  listAdminTopics,
  reorderTopics,
  updateCourse,
  updateTopic,
} from "./service.ts";
import { MAX_PLAYLIST_ITEMS, parsePlaylistHtml, parsePlaylistId, playlistPageUrl } from "./youtube.ts";

/* ---------------- validation ---------------- */
const LEVELS = ["beginner", "intermediate", "advanced"] as const;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

const title = z.string().trim().min(1, "Sarlavha kiritilishi shart").max(160, "Sarlavha juda uzun (ko'pi bilan 160 belgi)");
const description = z.string().trim().max(4000, "Tavsif juda uzun (ko'pi bilan 4000 belgi)");
const level = z.enum(LEVELS, { message: "Daraja: beginner, intermediate yoki advanced" });
/** https URL or a site-relative path; "" / null clears the cover. */
const coverUrl = z
  .union([z.string().trim().max(500, "Rasm manzili juda uzun"), z.null()])
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^https:\/\/[^\s]+$/i.test(v) || /^\/[^\s/][^\s]*$/.test(v), "Rasm manzili https:// yoki / bilan boshlanishi kerak");

const courseCreateSchema = z.object({
  title,
  description: description.default(""),
  level: level.default("beginner"),
  coverUrl: coverUrl.optional().transform((v) => v ?? null),
  published: z.boolean().default(false),
});

const coursePatchSchema = z
  .object({ title, description, level, coverUrl, published: z.boolean() })
  .partial()
  .refine((o) => Object.keys(o).length > 0, "O'zgartirish uchun kamida bitta maydon yuboring");

const summary = z.string().trim().max(5000, "Qisqacha mazmun juda uzun (ko'pi bilan 5000 belgi)");
const durationSec = z.number().int("Davomiylik butun son bo'lishi kerak").min(0).max(86_400, "Davomiylik 24 soatdan oshmasin");
const videoRef = {
  youtubeUrl: z.string().trim().max(500).optional(),
  videoId: z.string().trim().optional(),
};

/** Resolve youtubeUrl / videoId to a validated 11-char id. */
function resolveVideoId(input: { youtubeUrl?: string; videoId?: string }): string | undefined {
  if (input.videoId !== undefined && input.videoId !== "") {
    if (!VIDEO_ID.test(input.videoId)) throw badRequest("YouTube video ID noto'g'ri");
    return input.videoId;
  }
  if (input.youtubeUrl !== undefined && input.youtubeUrl !== "") {
    const id = VIDEO_ID.test(input.youtubeUrl) ? input.youtubeUrl : youtubeVideoId(input.youtubeUrl);
    if (!id) throw badRequest("YouTube havolasi noto'g'ri. Masalan: https://www.youtube.com/watch?v=...");
    return id;
  }
  return undefined;
}

const topicCreateSchema = z.object({
  title,
  ...videoRef,
  summary: summary.default(""),
  durationSec: durationSec.default(0),
});

const topicPatchSchema = z
  .object({ title, ...videoRef, summary, durationSec })
  .partial()
  .refine((o) => Object.values(o).some((v) => v !== undefined), "O'zgartirish uchun kamida bitta maydon yuboring");

const reorderSchema = z.object({
  topicIds: z.array(idParam).min(1, "Mavzular ro'yxati bo'sh").max(1000),
});

const bulkSchema = z.object({
  items: z
    .array(
      z.object({
        videoId: z.string().regex(VIDEO_ID, "YouTube video ID noto'g'ri"),
        title,
        summary: summary.default(""),
        durationSec: durationSec.default(0),
      }),
    )
    .min(1, "Kamida bitta video tanlang")
    .max(MAX_PLAYLIST_ITEMS, `Bir martada ko'pi bilan ${MAX_PLAYLIST_ITEMS} ta video`),
});

const playlistSchema = z.object({ playlistUrl: z.string().trim().min(1, "Playlist havolasini kiriting").max(500) });

const PLAYLIST_FAILED = "YouTube playlist'ni yuklab bo'lmadi. Havolani tekshiring yoki keyinroq qayta urining.";

/**
 * Admin API, mounted at /api/admin. Every route needs a logged-in user whose CURRENT
 * users.role is 'admin' (re-read per request, so revoking takes effect immediately).
 */
export function createAdminRouter(ctx: AppContext): Router {
  const router = Router();
  router.use(requireAuth(ctx), requireAdmin(ctx));

  router.get("/stats", (_req, res) => {
    res.json({ stats: getStats(ctx.db, ctx.now()) });
  });

  /* ---------- courses ---------- */
  router.get("/courses", (_req, res) => {
    res.json({ courses: listAdminCourses(ctx.db) });
  });

  router.post("/courses", (req, res) => {
    const input = parse(courseCreateSchema, req.body);
    res.status(201).json({ course: createCourse(ctx.db, input, ctx.now()) });
  });

  router.get("/courses/:courseId", (req, res) => {
    const course = getAdminCourse(ctx.db, parse(idParam, req.params.courseId));
    if (!course) throw notFound("Kurs topilmadi");
    res.json({ course });
  });

  router.patch("/courses/:courseId", (req, res) => {
    const courseId = parse(idParam, req.params.courseId);
    const patch = parse(coursePatchSchema, req.body);
    res.json({ course: updateCourse(ctx.db, courseId, patch) });
  });

  router.delete("/courses/:courseId", (req, res) => {
    deleteCourse(ctx.db, parse(idParam, req.params.courseId));
    res.status(204).end();
  });

  /* ---------- topics ---------- */
  router.get("/courses/:courseId/topics", (req, res) => {
    res.json({ topics: listAdminTopics(ctx.db, parse(idParam, req.params.courseId)) });
  });

  router.post("/courses/:courseId/topics", (req, res) => {
    const courseId = parse(idParam, req.params.courseId);
    const input = parse(topicCreateSchema, req.body);
    const videoId = resolveVideoId(input);
    if (!videoId) throw badRequest("YouTube havolasi yoki video ID kiritilishi shart");
    const topic = createTopic(ctx.db, courseId, {
      title: input.title,
      videoId,
      summary: input.summary,
      durationSec: input.durationSec,
    });
    res.status(201).json({ topic });
  });

  router.post("/courses/:courseId/topics/bulk", (req, res) => {
    const courseId = parse(idParam, req.params.courseId);
    const { items } = parse(bulkSchema, req.body);
    const result = bulkCreateTopics(ctx.db, courseId, items);
    res.status(201).json(result);
  });

  router.post("/courses/:courseId/topics/reorder", (req, res) => {
    const courseId = parse(idParam, req.params.courseId);
    const { topicIds } = parse(reorderSchema, req.body);
    res.json({ topics: reorderTopics(ctx.db, courseId, topicIds) });
  });

  router.patch("/topics/:topicId", (req, res) => {
    const topicId = parse(idParam, req.params.topicId);
    const input = parse(topicPatchSchema, req.body);
    const topic = updateTopic(ctx.db, topicId, {
      title: input.title,
      summary: input.summary,
      durationSec: input.durationSec,
      videoId: resolveVideoId(input),
    });
    res.json({ topic });
  });

  router.delete("/topics/:topicId", (req, res) => {
    deleteTopic(ctx.db, parse(idParam, req.params.topicId));
    res.status(204).end();
  });

  /* ---------- YouTube playlist import (preview only; no DB writes) ---------- */
  router.post("/courses/:courseId/import-playlist", async (req, res) => {
    const courseId = parse(idParam, req.params.courseId);
    if (!getAdminCourse(ctx.db, courseId)) throw notFound("Kurs topilmadi");
    const { playlistUrl } = parse(playlistSchema, req.body);
    const playlistId = parsePlaylistId(playlistUrl);
    if (!playlistId) {
      throw badRequest("Playlist havolasi noto'g'ri. Masalan: https://www.youtube.com/playlist?list=PL...");
    }
    let html: string;
    try {
      html = await getPlaylistFetcher(ctx)(playlistPageUrl(playlistId));
    } catch (err) {
      console.warn(`[admin] playlist fetch failed for ${playlistId}:`, (err as Error).message);
      throw new HttpError(502, "PLAYLIST_FETCH_FAILED", PLAYLIST_FAILED);
    }
    const preview = parsePlaylistHtml(html, playlistId);
    if (!preview) throw new HttpError(502, "PLAYLIST_FETCH_FAILED", PLAYLIST_FAILED);
    if (preview.items.length === 0) {
      throw new HttpError(502, "PLAYLIST_EMPTY", "Playlist'da video topilmadi (u yopiq yoki bo'sh bo'lishi mumkin)");
    }
    // Mark videos the course already has, so the client can pre-uncheck them.
    const existing = new Set(
      listAdminTopics(ctx.db, courseId)
        .map((t) => t.videoId)
        .filter((v): v is string => v !== null),
    );
    res.json({
      playlist: {
        ...preview,
        items: preview.items.map((it) => ({ ...it, alreadyInCourse: existing.has(it.videoId) })),
      },
    });
  });

  return router;
}
