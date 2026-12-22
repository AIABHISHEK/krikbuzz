import { isLegal } from "../../src/scoring/rules.js";
import type { Ball } from "../../src/scoring/types.js";

/**
 * Builds an innings ball by ball, tracking seq, over_no and ball_in_over the way the
 * simulator will, so tests only state what happens on each delivery.
 */
export function innings(inningsNo: 1 | 2, battingTeam = inningsNo === 1 ? "IND" : "AUS") {
  const balls: Ball[] = [];
  let legalInOver = 0;
  let overNo = 0;

  const add = (partial: Partial<Ball> = {}, seq?: number): Ball => {
    const ball: Ball = {
      seq: seq ?? balls.length + 1,
      innings: inningsNo,
      over_no: overNo,
      ball_in_over: legalInOver,
      batting_team: battingTeam,
      batter: "A",
      non_striker: "B",
      bowler: "X",
      runs_bat: 0,
      extras_type: null,
      extras_runs: 0,
      is_legal: true,
      wicket_kind: null,
      wicket_player: null,
      ...partial,
    };
    ball.is_legal = isLegal(ball);
    balls.push(ball);
    if (ball.is_legal) {
      legalInOver += 1;
      if (legalInOver === 6) {
        legalInOver = 0;
        overNo += 1;
      }
    }
    return ball;
  };

  return { balls, add };
}

/** Re-numbers seq so a second innings continues after the first. */
export function concat(...parts: Ball[][]): Ball[] {
  return parts.flat().map((b, i) => ({ ...b, seq: i + 1 }));
}
