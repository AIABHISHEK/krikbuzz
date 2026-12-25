import { Router, type Request } from "express";
import { z } from "zod";
import { optionalAuth, requireAuth } from "../auth/middleware.js";
import { MAX_SEQ } from "../balls/repo.js";
import { HttpError, parseBody, parseQuery } from "../http/errors.js";
import { findMatch } from "../matches/repo.js";
import { BUCKETS } from "../scoring/index.js";
import { LeaderboardCache } from "./leaderboard.js";
import { createPrediction, predictionsOf, toPredictionDto } from "./repo.js";

/** Mounted at /api/matches/:id. */
export const predictionsRouter = Router({ mergeParams: true });

const LEADERBOARD_SIZE = 50;
const leaderboards = new LeaderboardCache();

const predictionBody = z.object({
  innings: z.union([z.literal(1), z.literal(2)], { error: "Innings must be 1 or 2" }),
  // Starts at 0, the same as over_no in balls: over 0 is the first over.
  over: z.number({ error: "Over must be a number" }).int("Over must be a whole number").min(0, "Over starts at 0").max(49),
  bucket: z.enum(BUCKETS, { error: "Bucket must be 0-5, 6-10 or 11+" }),
});

const gameQuery = z.object({
  game: z.coerce.number().int().min(1).max(MAX_SEQ).optional(),
});

/** The :id from the parent path (merged params are typed loosely). */
const matchIdOf = (req: Request) => String((req.params as { id?: string }).id);

async function loadMatch(id: string) {
  const match = await findMatch(id);
  if (!match) throw new HttpError(404, "Match not found");
  return match;
}

predictionsRouter.post("/predictions", requireAuth, async (req, res) => {
  const { innings, over, bucket } = parseBody(predictionBody, req.body);
  const result = await createPrediction({
    userId: req.user!.id,
    matchId: matchIdOf(req),
    innings,
    over,
    bucket,
  });
  switch (result.kind) {
    case "created":
      res.status(201).json({ prediction: toPredictionDto(result.prediction) });
      return;
    case "duplicate":
      // One prediction per fan per over; the existing one is returned so the app can show it.
      res.status(409).json({ error: "You already predicted this over", prediction: toPredictionDto(result.prediction) });
      return;
    case "locked":
      throw new HttpError(422, "This over has started, so predictions for it are locked");
    case "noSuchOver":
      throw new HttpError(422, "This game has no such over");
    case "noMatch":
      throw new HttpError(404, "Match not found");
  }
});

/** The signed-in fan's predictions for a game (the current one by default). */
predictionsRouter.get("/predictions/me", requireAuth, async (req, res) => {
  const { game } = parseQuery(gameQuery, req.query);
  const match = await loadMatch(matchIdOf(req));
  const gameNo = game ?? match.current_game;
  const rows = await predictionsOf(req.user!.id, match.id, gameNo);
  res.json({ gameNo, predictions: rows.map(toPredictionDto) });
});

/** Ranked fans for one game (the current one by default). Public; a token adds the fan's own row. */
predictionsRouter.get("/leaderboard", optionalAuth, async (req, res) => {
  const { game } = parseQuery(gameQuery, req.query);
  const match = await loadMatch(matchIdOf(req));
  const gameNo = game ?? match.current_game;
  const rows = await leaderboards.get(match.id, gameNo);
  const userId = req.user?.id;
  const view = (row: (typeof rows)[number]) => ({
    rank: row.rank,
    name: row.name,
    points: row.points,
    predictions: row.predictions,
    you: row.userId === userId,
  });
  const me = userId ? rows.find((r) => r.userId === userId) : undefined;
  res.json({
    gameNo,
    leaderboard: rows.slice(0, LEADERBOARD_SIZE).map(view),
    me: me ? view(me) : null,
    total: rows.length,
  });
});
