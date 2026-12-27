import type { WicketKind } from "./types.js";

/** "Bowled by Sami Frost", "Caught off Ravi Thorne", "Run out" (scorecard and wicket alerts). */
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
