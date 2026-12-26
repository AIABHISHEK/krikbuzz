import { Router, type Request } from "express";
import { z } from "zod";
import { optionalAuth } from "../auth/middleware.js";
import type { RateLimiter } from "../chat/rateLimit.js";
import { HttpError, parseBody } from "../http/errors.js";
import { findMatch } from "../matches/repo.js";
import type { AskService } from "./service.js";

export interface AskDeps {
  service: Pick<AskService, "ask">;
  limiter: RateLimiter;
  /** Shown with a 429, e.g. "5 questions a minute". */
  limitText: string;
}

export const MAX_QUESTION_LENGTH = 200;

const CONTROL = /[\u0000-\u001F\u007F]/g;
const askBody = z.object({
  question: z
    .string({ error: "Write a question" })
    .transform((q) => q.replace(CONTROL, " ").replace(/\s+/g, " ").trim())
    .pipe(
      z
        .string()
        .min(1, "Write a question")
        .max(MAX_QUESTION_LENGTH, `Use at most ${MAX_QUESTION_LENGTH} characters`),
    ),
});

/** A signed-in fan is limited by account, anyone else by IP address. */
const askerKey = (req: Request) => (req.user ? `user:${req.user.id}` : `ip:${req.ip ?? "unknown"}`);

/** Mounted at /api/matches/:id. Open to everyone; a token is optional. */
export function askRouter(deps: AskDeps): Router {
  const router = Router({ mergeParams: true });

  router.post("/ask", optionalAuth, async (req, res) => {
    const { question } = parseBody(askBody, req.body);
    const match = await findMatch(String((req.params as { id?: string }).id));
    if (!match) throw new HttpError(404, "Match not found");

    const rate = await deps.limiter.hit(askerKey(req));
    if (!rate.allowed) {
      const retryAfter = Math.max(1, Math.ceil(rate.retryAfterMs / 1000));
      res.set("Retry-After", String(retryAfter));
      res.status(429).json({ error: `Slow down. You can ask ${deps.limitText}.`, retryAfter });
      return;
    }

    res.json(await deps.service.ask(match, question));
  });

  return router;
}
