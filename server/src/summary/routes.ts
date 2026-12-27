import { Router } from "express";
import { z } from "zod";
import { MAX_SEQ } from "../balls/repo.js";
import { HttpError, parseQuery } from "../http/errors.js";
import { findMatch } from "../matches/repo.js";
import { summariesOf } from "./repo.js";

const summariesQuery = z.object({ game: z.coerce.number().int().min(1).max(MAX_SEQ).optional() });

/** Mounted at /api/matches/:id. Public, like the scorecard. */
export const summaryRouter = Router({ mergeParams: true });

summaryRouter.get("/summaries", async (req, res) => {
  const { game } = parseQuery(summariesQuery, req.query);
  const match = await findMatch(String((req.params as { id?: string }).id));
  if (!match) throw new HttpError(404, "Match not found");
  const gameNo = game ?? match.current_game;
  res.json({ game: gameNo, summaries: await summariesOf(match.id, gameNo) });
});
