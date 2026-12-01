import { Router, type RequestHandler } from "express";
import type { AppContext } from "../../context.ts";
import { currentUser, requireAuth } from "../../middleware/auth.ts";
import { idParam, parse } from "../../middleware/validate.ts";
import { assertChatRate, type ChatAction } from "./limits.ts";
import {
  createMessage,
  createMessageSchema,
  deleteMessage,
  editMessage,
  editMessageSchema,
  listChannels,
  listMessages,
  listMessagesQuery,
} from "./service.ts";

/**
 * Mounted at /api. Auth is applied per route (no router.use) so unknown /api paths
 * still reach the global 404 handler.
 */
export function createCommunityRouter(ctx: AppContext): Router {
  const router = Router();
  const auth = requireAuth(ctx);

  // Per-user limits shared with the socket handlers; requireAuth runs first so req.user is set.
  const limit =
    (action: ChatAction): RequestHandler =>
    (req, _res, next) => {
      assertChatRate(ctx, action, currentUser(req).id);
      next();
    };

  router.get("/courses/:courseId/channels", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    const courseId = parse(idParam, req.params.courseId);
    res.json({ channels: listChannels(ctx, userId, courseId) });
  });

  router.get("/channels/:channelId/messages", auth, (req, res) => {
    const { id: userId } = currentUser(req);
    const channelId = parse(idParam, req.params.channelId);
    const query = parse(listMessagesQuery, req.query);
    res.json(listMessages(ctx, userId, channelId, query));
  });

  router.post("/channels/:channelId/messages", auth, limit("send"), (req, res) => {
    const user = currentUser(req);
    const channelId = parse(idParam, req.params.channelId);
    const input = parse(createMessageSchema, req.body);
    const message = createMessage(ctx, user, { channelId, body: input.body, replyToId: input.replyToId });
    res.status(201).json(message);
  });

  router.patch("/messages/:messageId", auth, limit("modify"), (req, res) => {
    const user = currentUser(req);
    const messageId = parse(idParam, req.params.messageId);
    const input = parse(editMessageSchema, req.body);
    res.json(editMessage(ctx, user, messageId, input.body));
  });

  router.delete("/messages/:messageId", auth, limit("modify"), (req, res) => {
    const user = currentUser(req);
    const messageId = parse(idParam, req.params.messageId);
    deleteMessage(ctx, user, messageId);
    res.status(204).end();
  });

  return router;
}
