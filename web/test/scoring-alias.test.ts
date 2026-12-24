import { buildScorecard, type Ball } from "@scoring";
import { describe, expect, it } from "vitest";

describe("@scoring alias", () => {
  it("builds a scorecard in the browser with the server's engine", () => {
    const base = { innings: 1 as const, over_no: 0, batting_team: "CYC", non_striker: "B", bowler: "X", extras_type: null, extras_runs: 0, is_legal: true, wicket_kind: null, wicket_player: null };
    const balls: Ball[] = [
      { ...base, seq: 1, ball_in_over: 0, batter: "A", runs_bat: 4 },
      { ...base, seq: 2, ball_in_over: 1, batter: "A", runs_bat: 1 },
    ];
    const card = buildScorecard(balls, { oversPerInnings: 5 });
    expect(card.innings[0]).toMatchObject({ runs: 5, wickets: 0, overs: "0.2" });
  });
});
