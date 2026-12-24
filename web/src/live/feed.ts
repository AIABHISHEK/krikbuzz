import { totalRuns } from "@scoring";
import type { BallMessage } from "../api/types";
import { runs } from "./describe";

export type FeedRow =
  | { kind: "ball"; ball: BallMessage }
  | { kind: "note"; key: string; text: string };

/** Ball rows plus end-of-over and innings-break notes, oldest first. */
export function feedRows(balls: readonly BallMessage[]): FeedRow[] {
  const rows: FeedRow[] = [];
  const score = { innings: 0, team: "", runs: 0, wickets: 0, overRuns: 0 };
  for (const ball of balls) {
    if (ball.innings !== score.innings) {
      if (score.innings !== 0) {
        rows.push({
          kind: "note",
          key: `break-${ball.seq}`,
          text: `Innings break: ${score.team} ${score.runs}/${score.wickets}. ${ball.batting_team} need ${runs(score.runs + 1)} to win.`,
        });
      }
      Object.assign(score, { innings: ball.innings, team: ball.batting_team, runs: 0, wickets: 0, overRuns: 0 });
    }
    score.runs += totalRuns(ball);
    score.overRuns += totalRuns(ball);
    if (ball.wicket_kind) score.wickets += 1;
    rows.push({ kind: "ball", ball });
    if (ball.is_legal && ball.ball_in_over === 5) {
      rows.push({
        kind: "note",
        key: `over-${ball.seq}`,
        text: `End of over ${ball.over_no + 1}: ${runs(score.overRuns)}, ${score.team} ${score.runs}/${score.wickets}`,
      });
      score.overRuns = 0;
    }
  }
  return rows;
}
