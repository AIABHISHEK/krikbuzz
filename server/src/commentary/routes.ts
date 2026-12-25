import { Router } from "express";
import { z } from "zod";
import { MAX_SEQ } from "../balls/repo.js";
import { HttpError, parseQuery } from "../http/errors.js";
import { findMatch } from "../matches/repo.js";
import { commentarySince, MAX_COMMENTARY_PER_PAGE } from "./repo.js";

const commentaryQuery = z.object({
  since: z.coerce.number().int().min(0).max(MAX_SEQ).default(0),
  game: z.coerce.number().int().min(1).max(MAX_SEQ).optional(),
});

/** Mounted at /api/matches/:id. Public, like the balls it describes. */
export const commentaryRouter = Router({ mergeParams: true });

commentaryRouter.get("/commentary", async (req, res) => {
  const { since, game } = parseQuery(commentaryQuery, req.query);
  const match = await findMatch(String((req.params as { id?: string }).id));
  if (!match) throw new HttpError(404, "Match not found");
  // Fetch one extra row to know whether another page follows.
  const rows = await commentarySince(match.id, since, MAX_COMMENTARY_PER_PAGE + 1, game);
  res.json({ commentary: rows.slice(0, MAX_COMMENTARY_PER_PAGE), hasMore: rows.length > MAX_COMMENTARY_PER_PAGE });
});
