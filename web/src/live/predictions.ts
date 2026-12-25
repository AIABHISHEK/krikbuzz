import { BALLS_PER_OVER, pointsFor, runsInOver, type Bucket, type Scorecard } from "@scoring";
import type { BallMessage, Prediction } from "../api/types";

/** One over of one game. `over` starts at 0. */
export interface OverRef {
  gameNo: number;
  innings: 1 | 2;
  over: number;
}

export const overKey = (o: OverRef) => `${o.gameNo}:${o.innings}:${o.over}`;

/** "0–5" for display; the API value stays "0-5". */
export const bucketLabel = (b: Bucket) => b.replace("-", "–");

/**
 * The over fans can predict now: the next one not yet started. During the last over
 * of the 1st innings that is the 2nd innings' first over; after a result, the first
 * over of the next game (the server sends predictions there too).
 */
export function openOver(gameNo: number, balls: readonly BallMessage[], scorecard: Scorecard): OverRef | null {
  if (scorecard.result) return { gameNo: gameNo + 1, innings: 1, over: 0 };
  const current = scorecard.innings.at(-1);
  const last = balls.at(-1);
  if (!current || !last) return { gameNo, innings: 1, over: 0 };
  if (current.complete) return current.innings === 1 ? { gameNo, innings: 2, over: 0 } : null;
  const next = last.over_no + 1;
  if (next < scorecard.oversPerInnings) return { gameNo, innings: current.innings, over: next };
  return current.innings === 1 ? { gameNo, innings: 2, over: 0 } : null;
}

/** The over being bowled right now, if one is part-way through. */
export function overInProgress(gameNo: number, balls: readonly BallMessage[], scorecard: Scorecard): OverRef | null {
  const current = scorecard.innings.at(-1);
  const last = balls.at(-1);
  if (!current || !last || current.complete) return null;
  const legal = balls.filter((b) => b.innings === last.innings && b.over_no === last.over_no && b.is_legal).length;
  return legal < BALLS_PER_OVER ? { gameNo, innings: last.innings, over: last.over_no } : null;
}

export type Outcome =
  | { state: "waiting" }
  | { state: "locked" }
  | { state: "scored"; runs: number; points: number }
  | { state: "notBowled" };

/**
 * What happened to a prediction, from the balls on screen. Points use the same rules as
 * the server, so the screen shows the result the moment the over's last ball arrives.
 */
export function outcomeOf(
  p: Pick<Prediction, "gameNo" | "innings" | "over" | "bucket">,
  gameNo: number,
  balls: readonly BallMessage[],
  scorecard: Scorecard,
): Outcome {
  if (p.gameNo !== gameNo) return { state: "waiting" };
  const inOver = balls.filter((b) => b.innings === p.innings && b.over_no === p.over);
  const later = balls.some((b) => b.innings > p.innings || (b.innings === p.innings && b.over_no > p.over));
  const inningsDone = scorecard.innings[p.innings - 1]?.complete ?? false;
  const finished = later || inningsDone || inOver.filter((b) => b.is_legal).length === BALLS_PER_OVER;
  if (inOver.length === 0) return finished || scorecard.result ? { state: "notBowled" } : { state: "waiting" };
  if (!finished) return { state: "locked" };
  const runs = runsInOver(balls, p.innings, p.over);
  return { state: "scored", runs, points: pointsFor(p.bucket, runs) };
}
