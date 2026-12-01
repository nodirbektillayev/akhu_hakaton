/**
 * Server-internal question pool per topic (AI-generated when configured, else the topic's
 * fallback questions), cached in `quizzes`. It has NO HTTP routes: the pool is only ever
 * read by the battle module, which samples questions from it behind the video-watched
 * gate. There is deliberately no quiz submit: completing a topic and its coins go
 * through the battle only, and the pool is never shown to users ahead of a battle.
 */
import type { AppContext, GeneratedQuestion } from "../../context.ts";
import { HttpError, forbidden, notFound } from "../../lib/errors.ts";
import { isEnrolled } from "../../lib/progress.ts";
import { sanitizeQuestions } from "./ai.ts";

/** Coins for the first completion of a topic (paid by the battle). */
export const QUIZ_PASS_COINS = 5;
/** Upper bound on how long a request waits for the model before using the fallback. */
const GENERATION_TIMEOUT_MS = 60_000;
/** After a failed generation the model is not called again for that topic for this long. */
export const GENERATION_RETRY_AFTER_MS = 5 * 60_000;

export type QuizSource = "ai" | "fallback";

export interface StoredQuiz {
  topicId: number;
  source: QuizSource;
  questions: GeneratedQuestion[];
}

export interface PublicQuiz {
  topicId: number;
  source: QuizSource;
  questions: Array<{ index: number; question: string; options: string[] }>;
}

interface TopicRow {
  id: number;
  course_id: number;
  title: string;
  summary: string;
  fallback_quiz_json: string | null;
  course_title: string;
}

const quizUnavailable = () =>
  new HttpError(503, "QUIZ_UNAVAILABLE", "Bu mavzu uchun test hozircha mavjud emas, keyinroq urinib ko'ring");

/** Strip answers and explanations from the pool. */
export function toPublicQuiz(quiz: StoredQuiz): PublicQuiz {
  return {
    topicId: quiz.topicId,
    source: quiz.source,
    questions: quiz.questions.map((q, index) => ({ index, question: q.question, options: [...q.options] })),
  };
}

/**
 * Validate untrusted question data (model output or stored JSON). sanitizeQuestions
 * assumes object elements with string fields, so normalize the shape first.
 */
function validateQuestions(raw: unknown): GeneratedQuestion[] {
  if (!Array.isArray(raw)) throw new Error("questions is not an array");
  const objects = raw
    .filter((q): q is Record<string, unknown> => typeof q === "object" && q !== null)
    .map((q) => ({ ...q, explanation: typeof q.explanation === "string" ? q.explanation : "" }));
  return sanitizeQuestions(objects as unknown as GeneratedQuestion[]);
}

/** Run fn with an AbortSignal that is aborted (and the race rejected) after ms. */
function withTimeout<T>(fn: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`timed out after ${ms} ms`);
      controller.abort(err);
      reject(err);
    }, ms);
    timer.unref?.();
  });
  return Promise.race([fn(controller.signal), timeout]).finally(() => clearTimeout(timer));
}

export function createQuizService(ctx: AppContext) {
  const { db } = ctx;
  /** In-flight quiz creation per topic: concurrent requests share one model call. */
  const pending = new Map<number, Promise<StoredQuiz>>();
  /** Last failed generation time (ms) per topic: the model is not retried until it expires. */
  const generationFailedAt = new Map<number, number>();

  function loadTopic(topicId: number): TopicRow {
    const row = db
      .prepare(
        `SELECT t.id, t.course_id, t.title, t.summary, t.fallback_quiz_json, c.title AS course_title
           FROM topics t JOIN courses c ON c.id = t.course_id
          WHERE t.id = ?`,
      )
      .get(topicId) as unknown as TopicRow | undefined;
    if (!row) throw notFound("Mavzu topilmadi");
    return row;
  }

  /** 404 for unknown topic, 403 when the user is not enrolled in its course. */
  function requireTopicAccess(userId: number, topicId: number): TopicRow {
    const topic = loadTopic(topicId);
    if (!isEnrolled(db, userId, topic.course_id)) throw forbidden("Testni ishlash uchun kursga yoziling");
    return topic;
  }

  function loadCachedQuiz(topicId: number): StoredQuiz | null {
    const row = db.prepare("SELECT questions_json, source FROM quizzes WHERE topic_id = ?").get(topicId) as unknown as
      | { questions_json: string; source: QuizSource }
      | undefined;
    if (!row) return null;
    return { topicId, source: row.source, questions: JSON.parse(row.questions_json) as GeneratedQuestion[] };
  }

  /** Insert unless another writer won the race; always return what is actually stored. */
  function storeQuiz(topicId: number, source: QuizSource, questions: GeneratedQuestion[]): StoredQuiz {
    db.prepare(
      "INSERT OR IGNORE INTO quizzes (topic_id, questions_json, source, created_at) VALUES (?, ?, ?, ?)",
    ).run(topicId, JSON.stringify(questions), source, ctx.now().toISOString());
    return loadCachedQuiz(topicId)!;
  }

  async function createQuiz(topic: TopicRow): Promise<StoredQuiz> {
    const generator = ctx.quizGenerator;
    const failedAt = generationFailedAt.get(topic.id);
    const recentlyFailed = failedAt !== undefined && ctx.now().getTime() - failedAt < GENERATION_RETRY_AFTER_MS;
    if (generator && !recentlyFailed) {
      try {
        // Input is DB content only: no user-provided text ever reaches the model.
        const raw = await withTimeout(
          (signal) =>
            generator.generate(
              { courseTitle: topic.course_title, topicTitle: topic.title, summary: topic.summary },
              { signal },
            ),
          GENERATION_TIMEOUT_MS,
        );
        const quiz = storeQuiz(topic.id, "ai", validateQuestions(raw));
        generationFailedAt.delete(topic.id);
        return quiz;
      } catch (err) {
        generationFailedAt.set(topic.id, ctx.now().getTime());
        console.error(
          `[quiz] AI generation failed for topic ${topic.id}, using fallback:`,
          err instanceof Error ? err.message : String(err),
        );
      }
    }
    let fallback: GeneratedQuestion[];
    try {
      if (!topic.fallback_quiz_json) throw new Error("no fallback quiz");
      fallback = validateQuestions(JSON.parse(topic.fallback_quiz_json));
    } catch (err) {
      console.error(
        `[quiz] no usable fallback quiz for topic ${topic.id}:`,
        err instanceof Error ? err.message : String(err),
      );
      throw quizUnavailable();
    }
    return storeQuiz(topic.id, "fallback", fallback);
  }

  async function getOrCreateQuiz(topic: TopicRow): Promise<StoredQuiz> {
    const cached = loadCachedQuiz(topic.id);
    if (cached) return cached;
    let inflight = pending.get(topic.id);
    if (!inflight) {
      inflight = createQuiz(topic).finally(() => pending.delete(topic.id));
      pending.set(topic.id, inflight);
    }
    return inflight;
  }

  /**
   * Ensure the topic's pool exists (generating/caching it on first use) and return it
   * without answers. Internal only (battle loadPool); never exposed over HTTP.
   */
  async function getQuiz(userId: number, topicId: number): Promise<PublicQuiz> {
    const topic = requireTopicAccess(userId, topicId);
    return toPublicQuiz(await getOrCreateQuiz(topic));
  }

  return { getQuiz };
}

const sharedServices = new WeakMap<AppContext, ReturnType<typeof createQuizService>>();

/**
 * One quiz service per app context (used by the battle service), so the in-flight
 * generation de-dup and the generation-failure backoff are global.
 */
export function getQuizService(ctx: AppContext): ReturnType<typeof createQuizService> {
  let svc = sharedServices.get(ctx);
  if (!svc) {
    svc = createQuizService(ctx);
    sharedServices.set(ctx, svc);
  }
  return svc;
}
