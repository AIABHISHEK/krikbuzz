import { BALLS_PER_OVER, totalRuns, type Ball } from "../scoring/index.js";

/** The batting side's score right after a ball, in that ball's innings. */
export interface ScoreAfter {
  runs: number;
  wickets: number;
  legalBalls: number;
  /** Runs needed to win, set in the 2nd innings. */
  target: number | null;
  oversPerInnings: number;
}

/**
 * Everything the commentary may say about one ball. It comes from the ball and the
 * score after it, nothing else, so a line built from it cannot carry an invented stat.
 */
export interface BallFacts {
  over: string;
  innings: 1 | 2;
  batting_team: string;
  bowler: string;
  batter: string;
  non_striker: string;
  runs_off_bat: number;
  extras: { type: NonNullable<Ball["extras_type"]>; runs: number } | null;
  total_runs_this_ball: number;
  wicket: { kind: NonNullable<Ball["wicket_kind"]>; player_out: string } | null;
  score_after_ball: string;
  chase: { target: number; runs_needed: number; balls_left: number } | null;
}

/** Over.ball as cricket writes it: "3.4". A wide or no-ball shares the number of the ball after it. */
export function overBall(ball: Pick<Ball, "over_no" | "ball_in_over">): string {
  return `${ball.over_no}.${ball.ball_in_over + 1}`;
}

export function factsFor(ball: Ball, score: ScoreAfter): BallFacts {
  const chase =
    score.target === null
      ? null
      : {
          target: score.target,
          runs_needed: Math.max(0, score.target - score.runs),
          balls_left: Math.max(0, score.oversPerInnings * BALLS_PER_OVER - score.legalBalls),
        };
  return {
    over: overBall(ball),
    innings: ball.innings,
    batting_team: ball.batting_team,
    bowler: ball.bowler,
    batter: ball.batter,
    non_striker: ball.non_striker,
    runs_off_bat: ball.runs_bat,
    extras: ball.extras_type ? { type: ball.extras_type, runs: ball.extras_runs } : null,
    total_runs_this_ball: totalRuns(ball),
    wicket: ball.wicket_kind ? { kind: ball.wicket_kind, player_out: ball.wicket_player ?? ball.batter } : null,
    score_after_ball: `${score.runs}/${score.wickets}`,
    chase,
  };
}

/** The people a line about this ball may name. */
export function peopleIn(facts: BallFacts): string[] {
  const people = [facts.bowler, facts.batter, facts.non_striker];
  if (facts.wicket) people.push(facts.wicket.player_out);
  return people;
}
