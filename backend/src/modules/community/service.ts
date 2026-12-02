import { z } from "zod";
import type { AppContext, BusEvents } from "../../context.ts";
import type { Db } from "../../db/index.ts";
import { badRequest, forbidden, notFound } from "../../lib/errors.ts";
import { isEnrolled } from "../../lib/progress.ts";
import type { AuthUser } from "../../middleware/auth.ts";
import { onMessageCreated } from "../achievements/service.ts";

export const MAX_BODY_LENGTH = 2000;
export const EXCERPT_LENGTH = 100;
export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;

/** Message text: trimmed, 1..2000 chars. Stored as plain text (no HTML escaping). */
export const messageBodySchema = z
  .string()
  .trim()
  .min(1, "Xabar bo'sh bo'lmasligi kerak")
  .max(MAX_BODY_LENGTH, `Xabar ${MAX_BODY_LENGTH} belgidan oshmasligi kerak`);

export const createMessageSchema = z.object({
  body: messageBodySchema,
  replyToId: z.number().int().positive().nullish(),
});

export const editMessageSchema = z.object({ body: messageBodySchema });

export const listMessagesQuery = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
});

// ---------------------------------------------------------------- types

export interface ChannelRow {
  id: number;
  course_id: number;
  name: string;
  description: string;
  position: number;
}

export interface MessageDto {
  id: number;
  channelId: number;
  body: string | null;
  deleted: boolean;
  author: { id: number; username: string; displayName: string };
  replyTo: {
    id: number;
    body: string | null;
    deleted: boolean;
    author: { id: number; displayName: string };
  } | null;
  createdAt: string;
  editedAt: string | null;
}

interface MessageJoinRow {
  id: number;
  channel_id: number;
  body: string;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
  author_id: number;
  author_username: string;
  author_display_name: string;
  r_id: number | null;
  r_body: string | null;
  r_deleted_at: string | null;
  r_author_id: number | null;
  r_author_display_name: string | null;
}

const MESSAGE_SELECT = `
  SELECT m.id, m.channel_id, m.body, m.created_at, m.edited_at, m.deleted_at,
         u.id AS author_id, u.username AS author_username, u.display_name AS author_display_name,
         r.id AS r_id, r.body AS r_body, r.deleted_at AS r_deleted_at,
         ru.id AS r_author_id, ru.display_name AS r_author_display_name
    FROM messages m
    JOIN users u ON u.id = m.user_id
    LEFT JOIN messages r ON r.id = m.reply_to_id
    LEFT JOIN users ru ON ru.id = r.user_id`;

const excerpt = (text: string) => (text.length > EXCERPT_LENGTH ? text.slice(0, EXCERPT_LENGTH) : text);

export function toDto(row: MessageJoinRow): MessageDto {
  const deleted = row.deleted_at !== null;
  return {
    id: row.id,
    channelId: row.channel_id,
    body: deleted ? null : row.body,
    deleted,
    author: { id: row.author_id, username: row.author_username, displayName: row.author_display_name },
    replyTo:
      row.r_id !== null && row.r_author_id !== null
        ? {
            id: row.r_id,
            body: row.r_deleted_at !== null || row.r_body === null ? null : excerpt(row.r_body),
            deleted: row.r_deleted_at !== null,
            author: { id: row.r_author_id, displayName: row.r_author_display_name ?? "" },
          }
        : null,
    createdAt: row.created_at,
    editedAt: row.edited_at,
  };
}

export function getMessageDto(db: Db, messageId: number): MessageDto | null {
  const row = db.prepare(`${MESSAGE_SELECT} WHERE m.id = ?`).get(messageId) as unknown as MessageJoinRow | undefined;
  return row ? toDto(row) : null;
}

// ---------------------------------------------------------------- access

export function getChannel(db: Db, channelId: number): ChannelRow | null {
  const row = db
    .prepare("SELECT id, course_id, name, description, position FROM channels WHERE id = ?")
    .get(channelId) as unknown as ChannelRow | undefined;
  return row ?? null;
}

const NOT_ENROLLED = "Hamjamiyatdan foydalanish uchun kursga yoziling";

/** 404 if the channel doesn't exist, 403 if the user isn't enrolled in its course. */
export function assertChannelAccess(ctx: AppContext, userId: number, channelId: number): ChannelRow {
  const channel = getChannel(ctx.db, channelId);
  if (!channel) throw notFound("Kanal topilmadi");
  if (!isEnrolled(ctx.db, userId, channel.course_id)) throw forbidden(NOT_ENROLLED);
  return channel;
}

function assertCourseAccess(ctx: AppContext, userId: number, courseId: number): void {
  const course = ctx.db.prepare("SELECT 1 FROM courses WHERE id = ?").get(courseId);
  if (!course) throw notFound("Kurs topilmadi");
  if (!isEnrolled(ctx.db, userId, courseId)) throw forbidden(NOT_ENROLLED);
}

function emit<K extends keyof BusEvents>(ctx: AppContext, event: K, payload: BusEvents[K]): void {
  ctx.bus.emit(event, payload);
}

// ---------------------------------------------------------------- channels

export function listChannels(ctx: AppContext, userId: number, courseId: number) {
  assertCourseAccess(ctx, userId, courseId);
  const channels = ctx.db
    .prepare(
      `SELECT c.id, c.name, c.description, c.position,
              (SELECT COUNT(*) FROM messages m WHERE m.channel_id = c.id AND m.deleted_at IS NULL) AS message_count,
              (SELECT MAX(m.id) FROM messages m WHERE m.channel_id = c.id AND m.deleted_at IS NULL) AS last_id
         FROM channels c
        WHERE c.course_id = ?
        ORDER BY c.position, c.id`,
    )
    .all(courseId) as unknown as Array<{
    id: number;
    name: string;
    description: string;
    position: number;
    message_count: number;
    last_id: number | null;
  }>;

  const lastStmt = ctx.db.prepare(
    `SELECT m.id, m.body, m.created_at, u.id AS author_id, u.display_name AS author_display_name
       FROM messages m JOIN users u ON u.id = m.user_id
      WHERE m.id = ?`,
  );

  return channels.map((c) => {
    const last =
      c.last_id === null
        ? undefined
        : (lastStmt.get(c.last_id) as unknown as
            | { id: number; body: string; created_at: string; author_id: number; author_display_name: string }
            | undefined);
    return {
      id: c.id,
      name: c.name,
      description: c.description,
      position: c.position,
      messageCount: c.message_count,
      lastMessage: last
        ? {
            id: last.id,
            body: excerpt(last.body),
            createdAt: last.created_at,
            author: { id: last.author_id, displayName: last.author_display_name },
          }
        : null,
    };
  });
}

// ---------------------------------------------------------------- messages

/** History page, oldest first. `before` is an exclusive message-id cursor. */
export function listMessages(
  ctx: AppContext,
  userId: number,
  channelId: number,
  opts: { before?: number; limit: number },
): { messages: MessageDto[]; hasMore: boolean } {
  assertChannelAccess(ctx, userId, channelId);
  const params: number[] = [channelId];
  let where = "m.channel_id = ?";
  if (opts.before !== undefined) {
    where += " AND m.id < ?";
    params.push(opts.before);
  }
  params.push(opts.limit + 1);
  const rows = ctx.db
    .prepare(`${MESSAGE_SELECT} WHERE ${where} ORDER BY m.id DESC LIMIT ?`)
    .all(...params) as unknown as MessageJoinRow[];
  const hasMore = rows.length > opts.limit;
  const page = rows.slice(0, opts.limit).reverse();
  return { messages: page.map(toDto), hasMore };
}

export interface CreateMessageInput {
  channelId: number;
  body: string;
  replyToId?: number | null;
}

/**
 * The single write path for new messages (REST and Socket.IO). Validates input,
 * checks enrollment and reply target, stores, and publishes "message:new".
 */
export function createMessage(ctx: AppContext, user: AuthUser, input: CreateMessageInput): MessageDto {
  const body = parseBody(input.body);
  assertChannelAccess(ctx, user.id, input.channelId);

  const replyToId = input.replyToId ?? null;
  if (replyToId !== null) {
    const target = ctx.db
      .prepare("SELECT channel_id, deleted_at FROM messages WHERE id = ?")
      .get(replyToId) as unknown as { channel_id: number; deleted_at: string | null } | undefined;
    if (!target || target.channel_id !== input.channelId) {
      throw badRequest("Javob berilayotgan xabar shu kanalda topilmadi");
    }
    if (target.deleted_at !== null) throw badRequest("O'chirilgan xabarga javob berib bo'lmaydi");
  }

  const result = ctx.db
    .prepare("INSERT INTO messages (channel_id, user_id, body, reply_to_id, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(input.channelId, user.id, body, replyToId, ctx.now().toISOString());
  const message = getMessageDto(ctx.db, Number(result.lastInsertRowid));
  if (!message) throw new Error("inserted message not found");
  emit(ctx, "message:new", { channelId: input.channelId, message });
  onMessageCreated(ctx, user.id); // achievements: first message
  ctx.bus.emit("learning:event", { userId: user.id, kind: "message_sent" }); // quests (not in a tx: already committed)
  return message;
}

function parseBody(raw: unknown): string {
  const result = messageBodySchema.safeParse(raw);
  if (!result.success) {
    throw badRequest(
      "Noto'g'ri ma'lumot",
      result.error.issues.map((i) => ({ path: "body", message: i.message })),
    );
  }
  return result.data;
}

interface OwnedMessageRow {
  id: number;
  channel_id: number;
  user_id: number;
  deleted_at: string | null;
}

/** Load a live message the user may modify: 404 unknown/deleted, 403 not own or not enrolled. */
function loadOwnMessage(ctx: AppContext, userId: number, messageId: number): OwnedMessageRow {
  const row = ctx.db
    .prepare("SELECT id, channel_id, user_id, deleted_at FROM messages WHERE id = ?")
    .get(messageId) as unknown as OwnedMessageRow | undefined;
  if (!row || row.deleted_at !== null) throw notFound("Xabar topilmadi");
  assertChannelAccess(ctx, userId, row.channel_id);
  if (row.user_id !== userId) throw forbidden("Faqat o'z xabaringizni o'zgartira olasiz");
  return row;
}

export function editMessage(ctx: AppContext, user: AuthUser, messageId: number, rawBody: unknown): MessageDto {
  const body = parseBody(rawBody);
  const row = loadOwnMessage(ctx, user.id, messageId);
  ctx.db
    .prepare("UPDATE messages SET body = ?, edited_at = ? WHERE id = ? AND deleted_at IS NULL")
    .run(body, ctx.now().toISOString(), row.id);
  const message = getMessageDto(ctx.db, row.id);
  if (!message) throw notFound("Xabar topilmadi");
  emit(ctx, "message:updated", { channelId: row.channel_id, message });
  return message;
}

/** Soft delete: the row stays (replies keep their link) but the body is hidden in DTOs. */
export function deleteMessage(ctx: AppContext, user: AuthUser, messageId: number): void {
  const row = loadOwnMessage(ctx, user.id, messageId);
  ctx.db
    .prepare("UPDATE messages SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL")
    .run(ctx.now().toISOString(), row.id);
  emit(ctx, "message:deleted", { channelId: row.channel_id, messageId: row.id });
}
