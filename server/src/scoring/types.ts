/** Extras on a delivery. null means a normal delivery. */
export type ExtrasType = "wide" | "noball" | "bye" | "legbye";

/**
 * One delivery, mirroring a row of the `balls` table.
 *
 * Run conventions:
 * - `runs_bat`: runs credited to the batter (always 0 on a wide, bye or leg bye).
 * - `extras_runs`: all extras on this delivery, including the 1-run penalty for a wide or no-ball
 *   (a wide that runs to the boundary is extras_runs = 5).
 * - Byes off a no-ball are not modelled; the simulator never produces them.
 */
export interface Ball {
  seq: number;
  innings: 1 | 2;
  over_no: number; // 0-based over index
  ball_in_over: number; // legal balls already bowled in this over before this delivery
  batting_team: string;
  batter: string;
  non_striker: string;
  bowler: string;
  runs_bat: number;
  extras_type: ExtrasType | null;
  extras_runs: number;
  is_legal: boolean;
  wicket_kind: WicketKind | null;
  wicket_player: string | null; // who is out (can be the non-striker on a run out)
}

export type WicketKind = "bowled" | "caught" | "lbw" | "stumped" | "hit wicket" | "run out";
