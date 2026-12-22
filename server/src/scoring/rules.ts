import type { Ball, WicketKind } from "./types.js";

/** Wides and no-balls are not legal deliveries and do not count toward the over. */
export function isLegal(ball: Pick<Ball, "extras_type">): boolean {
  return ball.extras_type !== "wide" && ball.extras_type !== "noball";
}

/** Runs added to the team total by this delivery. */
export function totalRuns(ball: Pick<Ball, "runs_bat" | "extras_runs">): number {
  return ball.runs_bat + ball.extras_runs;
}

/** Runs charged to the bowler: off the bat plus wides and no-balls, but not byes or leg byes. */
export function bowlerRuns(ball: Pick<Ball, "runs_bat" | "extras_type" | "extras_runs">): number {
  const penaltyExtras = ball.extras_type === "wide" || ball.extras_type === "noball" ? ball.extras_runs : 0;
  return ball.runs_bat + penaltyExtras;
}

/** A batter faces every delivery except a wide (a no-ball counts as a ball faced). */
export function countsAsBallFaced(ball: Pick<Ball, "extras_type">): boolean {
  return ball.extras_type !== "wide";
}

const BOWLER_WICKETS: ReadonlySet<WicketKind> = new Set(["bowled", "caught", "lbw", "stumped", "hit wicket"]);

/** Run outs count to the team but not to the bowler. */
export function creditsBowler(kind: WicketKind | null): boolean {
  return kind !== null && BOWLER_WICKETS.has(kind);
}

/** Short label for a ball feed: "•", "4", "W", "1wd", "nb", "2lb". */
export function ballLabel(ball: Ball): string {
  if (ball.wicket_kind) return "W";
  switch (ball.extras_type) {
    case "wide":
      return ball.extras_runs > 1 ? `${ball.extras_runs}wd` : "wd";
    case "noball":
      return ball.runs_bat > 0 ? `nb+${ball.runs_bat}` : "nb";
    case "bye":
      return `${ball.extras_runs}b`;
    case "legbye":
      return `${ball.extras_runs}lb`;
    default:
      return ball.runs_bat === 0 ? "•" : String(ball.runs_bat);
  }
}
