// Words and labels for balls, as the design system's OverStrip and BallFeed specify.
import { ballLabel, totalRuns, type Ball, type WicketKind } from "@scoring";

export type ChipKind = "dot" | "run" | "four" | "six" | "wicket" | "extra";

export function chipKind(ball: Ball): ChipKind {
  if (ball.wicket_kind) return "wicket";
  if (ball.extras_type) return "extra";
  if (ball.runs_bat === 4) return "four";
  if (ball.runs_bat === 6) return "six";
  return ball.runs_bat === 0 ? "dot" : "run";
}

/** The chip's text: "•", "1", "4", "W", "wd", "nb+2", "2lb". */
export const chipLabel = ballLabel;

export const runs = (n: number) => `${n} ${n === 1 ? "run" : "runs"}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function extrasText(ball: Ball): string | null {
  switch (ball.extras_type) {
    case "wide":
      return ball.extras_runs > 1 ? `wide, ${runs(ball.extras_runs)}` : "wide";
    case "noball":
      return ball.runs_bat > 0 ? `no-ball, ${runs(ball.runs_bat)} off the bat` : "no-ball";
    case "bye":
      return plural(ball.extras_runs, "bye", "byes");
    case "legbye":
      return plural(ball.extras_runs, "leg bye", "leg byes");
    default:
      return null;
  }
}

/** The outcome in plain words for the feed: "2 runs", "four", "wide", "out, bowled". */
export function outcomeText(ball: Ball): string {
  if (ball.wicket_kind) {
    const scored = totalRuns(ball);
    const how = `out, ${ball.wicket_kind}`;
    const who = ball.wicket_player && ball.wicket_player !== ball.batter ? `${ball.wicket_player} ` : "";
    return `${who}${how}${scored > 0 ? ` (${runs(scored)})` : ""}`;
  }
  const extras = extrasText(ball);
  if (extras) return extras;
  if (ball.runs_bat === 4) return "four";
  if (ball.runs_bat === 6) return "six";
  return ball.runs_bat === 0 ? "no run" : runs(ball.runs_bat);
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The chip's accessible name: "Four", "Wicket, bowled", "Wide", "Dot ball". */
export function chipName(ball: Ball): string {
  if (ball.wicket_kind) return `Wicket, ${ball.wicket_kind}`;
  if (ball.extras_type) return capitalize(extrasText(ball)!);
  if (ball.runs_bat === 0) return "Dot ball";
  return capitalize(outcomeText(ball));
}

/** Over.ball as cricket writes it. A wide or no-ball shares the number of the ball after it. */
export function overBall(ball: Ball): string {
  return `${ball.over_no}.${ball.ball_in_over + 1}`;
}

/** "Bowled by Sami Frost", "Caught off Ravi Thorne", "Run out". */
export function dismissalText(kind: WicketKind, bowler: string): string {
  switch (kind) {
    case "bowled":
      return `Bowled by ${bowler}`;
    case "caught":
      return `Caught off ${bowler}`;
    case "lbw":
      return `Leg before wicket, ${bowler}`;
    case "stumped":
      return `Stumped off ${bowler}`;
    case "hit wicket":
      return `Hit wicket off ${bowler}`;
    case "run out":
      return "Run out";
  }
}
