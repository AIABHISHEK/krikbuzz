import { Router } from "express";
import { z } from "zod";
import { ballsOfGame, ballsSince, MAX_BALLS_PER_PAGE, MAX_SEQ, toBallMessage } from "../balls/repo.js";
import { HttpError, parseQuery } from "../http/errors.js";
import { buildScorecard } from "../scoring/index.js";
import { findMatch, listMatches, toMatchDto } from "./repo.js";

// Reads are public: fans can follow the score before signing in.
export const matchesRouter = Router();

const ballsQuery = z.object({
  since: z.coerce.number().int().min(0).max(MAX_SEQ).default(0),
  // Optional: only one game of the looping demo (the match screen loads the current one).
  game: z.coerce.number().int().min(1).max(MAX_SEQ).optional(),
});

async function loadMatch(id: string) {
  const match = await findMatch(id);
  if (!match) throw new HttpError(404, "Match not found");
  return match;
}

matchesRouter.get("/", async (_req, res) => {
  const matches = await listMatches();
  res.json({ matches: matches.map(toMatchDto) });
});

matchesRouter.get("/:id/balls", async (req, res) => {
  const { since, game } = parseQuery(ballsQuery, req.query);
  const match = await loadMatch(req.params.id);
  // Fetch one extra row to know whether another page follows.
  const rows = await ballsSince(match.id, since, MAX_BALLS_PER_PAGE + 1, game);
  const hasMore = rows.length > MAX_BALLS_PER_PAGE;
  res.json({ balls: rows.slice(0, MAX_BALLS_PER_PAGE).map(toBallMessage), hasMore });
});

matchesRouter.get("/:id/scorecard", async (req, res) => {
  const match = await loadMatch(req.params.id);
  const balls = await ballsOfGame(match.id, match.current_game);
  res.json({
    match: toMatchDto(match),
    gameNo: match.current_game,
    scorecard: buildScorecard(balls, { oversPerInnings: match.overs_per_innings }),
  });
});
