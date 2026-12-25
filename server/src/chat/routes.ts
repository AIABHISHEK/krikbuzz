import { Router, type Request } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/middleware.js";
import { HttpError, parseBody, parseQuery } from "../http/errors.js";
import { findMatch } from "../matches/repo.js";
import type { ChatBus } from "../realtime/chatBus.js";
import type { Moderator } from "./moderation.js";
import type { RateLimiter } from "./rateLimit.js";
import { insertMessage, MAX_MESSAGES_PER_PAGE, messagesOf, toChatMessage } from "./repo.js";

export interface ChatDeps {
  moderator: Moderator;
  limiter: RateLimiter;
  bus: ChatBus;
  /** Shown to the fan with a 429, e.g. "5 messages every 10 seconds". */
  limitText: string;
}

export const MAX_CHAT_LENGTH = 500;

// Control characters are removed and runs of whitespace (newlines too) become one space.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const chatBody = z.object({
  text: z
    .string({ error: "Write a message" })
    .transform((t) => t.replace(CONTROL, "").replace(/\s+/g, " ").trim())
    .pipe(
      z
        .string()
        .min(1, "Write a message")
        .max(MAX_CHAT_LENGTH, `Use at most ${MAX_CHAT_LENGTH} characters`),
    ),
});

const listQuery = z.object({
  after: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_MESSAGES_PER_PAGE).default(MAX_MESSAGES_PER_PAGE),
});

const matchIdOf = (req: Request) => String((req.params as { id?: string }).id);

async function loadMatch(id: string) {
  const match = await findMatch(id);
  if (!match) throw new HttpError(404, "Match not found");
  return match;
}

/** Mounted at /api/matches/:id. */
export function chatRouter(deps: ChatDeps): Router {
  const router = Router({ mergeParams: true });

  // Order matters: a bad request costs nothing, then the rate limit, then moderation,
  // so flooding never reaches the AI. Every checked attempt counts, blocked ones too.
  router.post("/chat", requireAuth, async (req, res) => {
    const { text } = parseBody(chatBody, req.body);
    const match = await loadMatch(matchIdOf(req));

    const rate = await deps.limiter.hit(req.user!.id);
    if (!rate.allowed) {
      const retryAfter = Math.max(1, Math.ceil(rate.retryAfterMs / 1000));
      res.set("Retry-After", String(retryAfter));
      res.status(429).json({ error: `Slow down. You can send ${deps.limitText}.`, retryAfter });
      return;
    }

    const verdict = await deps.moderator.check(text);
    if (!verdict.allowed) {
      // Blocked text is not stored or echoed back.
      res.status(422).json({ error: "Not posted. This message breaks the chat rules.", category: verdict.category });
      return;
    }

    const message = toChatMessage(await insertMessage(match.id, req.user!.id, text));
    deps.bus.publish(message);
    res.status(201).json({ message });
  });

  router.get("/chat", async (req, res) => {
    const { after, limit } = parseQuery(listQuery, req.query);
    const match = await loadMatch(matchIdOf(req));
    const rows = await messagesOf(match.id, after, limit);
    res.json({ messages: rows.map(toChatMessage) });
  });

  return router;
}
