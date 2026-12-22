import { describe, expect, it } from "vitest";
import { buildScorecard } from "../../src/scoring/scorecard.js";
import { concat, innings } from "./factory.js";

const OPTS = { oversPerInnings: 2 };

describe("buildScorecard: first innings", () => {
  it("counts only legal balls toward overs", () => {
    const inn = innings(1);
    inn.add({ runs_bat: 1 });
    inn.add({ extras_type: "wide", extras_runs: 1 });
    inn.add({ extras_type: "noball", extras_runs: 1 });
    inn.add({ extras_type: "legbye", extras_runs: 1 });
    inn.add({ runs_bat: 4 });

    const [first] = buildScorecard(inn.balls, OPTS).innings;
    expect(first!.legalBalls).toBe(3);
    expect(first!.overs).toBe("0.3");
    expect(first!.runs).toBe(8);
    expect(first!.runRate).toBe(16);
    expect(first!.extras).toEqual({ wide: 1, noball: 1, bye: 0, legbye: 1, total: 3 });
  });

  it("builds batter and bowler figures", () => {
    const inn = innings(1);
    inn.add({ runs_bat: 4 });
    inn.add({ runs_bat: 6 });
    inn.add({ extras_type: "wide", extras_runs: 1 }); // not faced by A
    inn.add({ extras_type: "noball", extras_runs: 1, runs_bat: 1 }); // faced by A
    inn.add({ extras_type: "bye", extras_runs: 2 }); // faced, not charged to X
    inn.add({ wicket_kind: "caught", wicket_player: "A" });

    const first = buildScorecard(inn.balls, OPTS).innings[0]!;
    const a = first.batters.find((b) => b.name === "A")!;
    expect(a).toMatchObject({ runs: 11, balls: 5, fours: 1, sixes: 1, out: true, strikeRate: 220 });
    expect(a.dismissal).toEqual({ kind: "caught", bowler: "X" });

    const x = first.bowlers.find((b) => b.name === "X")!;
    expect(x).toMatchObject({ legalBalls: 4, overs: "0.4", runs: 13, wickets: 1, wides: 1, noballs: 1 });
    expect(first.batters.map((b) => b.name)).toEqual(["A", "B"]);
  });

  it("economy is null until the bowler bowls a legal ball", () => {
    const inn = innings(1);
    inn.add({ extras_type: "wide", extras_runs: 1 });
    expect(buildScorecard(inn.balls, OPTS).innings[0]!.bowlers[0]!.economy).toBeNull();
    inn.add({ runs_bat: 2 });
    expect(buildScorecard(inn.balls, OPTS).innings[0]!.bowlers[0]!.economy).toBe(18);
  });

  it("does not credit the bowler with a run out", () => {
    const inn = innings(1);
    inn.add({ runs_bat: 1, wicket_kind: "run out", wicket_player: "B" });
    const first = buildScorecard(inn.balls, OPTS).innings[0]!;
    expect(first.wickets).toBe(1);
    expect(first.bowlers[0]!.wickets).toBe(0);
    expect(first.batters.find((b) => b.name === "B")!.out).toBe(true);
    expect(first.batters.find((b) => b.name === "A")!.out).toBe(false);
  });

  it("records fall of wickets with score and overs", () => {
    const inn = innings(1);
    inn.add({ runs_bat: 4 });
    inn.add({ wicket_kind: "bowled", wicket_player: "A" });
    inn.add({ batter: "C", runs_bat: 2 });
    inn.add({ batter: "C", wicket_kind: "lbw", wicket_player: "C" });

    const first = buildScorecard(inn.balls, OPTS).innings[0]!;
    expect(first.fallOfWickets).toEqual([
      { wicket: 1, runs: 4, overs: "0.2", player: "A" },
      { wicket: 2, runs: 6, overs: "0.4", player: "C" },
    ]);
  });

  it("counts a maiden only for a full over with no runs charged to the bowler", () => {
    const inn = innings(1);
    for (let i = 0; i < 5; i++) inn.add();
    inn.add({ extras_type: "legbye", extras_runs: 1 }); // leg byes keep the maiden
    for (let i = 0; i < 6; i++) inn.add({ bowler: "Y", runs_bat: i === 0 ? 1 : 0 });

    const first = buildScorecard(inn.balls, OPTS).innings[0]!;
    expect(first.bowlers.find((b) => b.name === "X")!.maidens).toBe(1);
    expect(first.bowlers.find((b) => b.name === "Y")!.maidens).toBe(0);
  });

  it("shows only the latest over in currentOver", () => {
    const inn = innings(1);
    for (let i = 0; i < 6; i++) inn.add();
    inn.add({ runs_bat: 4 });
    inn.add({ extras_type: "wide", extras_runs: 1 });

    const first = buildScorecard(inn.balls, OPTS).innings[0]!;
    expect(first.currentOver.map((b) => b.label)).toEqual(["4", "wd"]);
  });

  it("ends the innings at the over limit", () => {
    const inn = innings(1);
    for (let i = 0; i < 11; i++) inn.add({ runs_bat: 1 });
    expect(buildScorecard(inn.balls, OPTS).innings[0]!.complete).toBe(false);
    inn.add({ runs_bat: 1 });
    expect(buildScorecard(inn.balls, OPTS).innings[0]!.complete).toBe(true);
  });

  it("ends the innings at 10 wickets", () => {
    const inn = innings(1);
    for (let i = 0; i < 10; i++) inn.add({ batter: `P${i}`, wicket_kind: "bowled", wicket_player: `P${i}` });
    const first = buildScorecard(inn.balls, { oversPerInnings: 20 }).innings[0]!;
    expect(first.wickets).toBe(10);
    expect(first.complete).toBe(true);
  });

  it("handles no balls at all", () => {
    expect(buildScorecard([], OPTS)).toEqual({ oversPerInnings: 2, innings: [], result: null });
  });
});

describe("buildScorecard: chase and result", () => {
  function firstInnings(runsPerBall: number) {
    const inn = innings(1, "IND");
    for (let i = 0; i < 12; i++) inn.add({ runs_bat: runsPerBall });
    return inn.balls; // 12 legal balls = 2 overs
  }

  it("computes target, runs needed, balls left and required rate", () => {
    const chase = innings(2, "AUS");
    for (let i = 0; i < 6; i++) chase.add({ runs_bat: 1 });
    const card = buildScorecard(concat(firstInnings(1), chase.balls), OPTS);

    const second = card.innings[1]!;
    expect(second.chase).toEqual({ target: 13, runsNeeded: 7, ballsLeft: 6, requiredRunRate: 7 });
    expect(second.complete).toBe(false);
    expect(card.result).toBeNull();
  });

  it("chasing team wins by wickets when the target is reached", () => {
    const chase = innings(2, "AUS");
    chase.add({ wicket_kind: "bowled", wicket_player: "A" });
    chase.add({ batter: "C", runs_bat: 6 });
    chase.add({ batter: "C", runs_bat: 6 });
    chase.add({ batter: "C", runs_bat: 1 });
    const card = buildScorecard(concat(firstInnings(1), chase.balls), OPTS);

    expect(card.innings[1]!.complete).toBe(true);
    expect(card.result).toEqual({ winner: "AUS", summary: "AUS won by 9 wickets" });
  });

  it("defending team wins by runs when the overs run out", () => {
    const chase = innings(2, "AUS");
    for (let i = 0; i < 12; i++) chase.add({ runs_bat: i === 0 ? 1 : 0 });
    const card = buildScorecard(concat(firstInnings(1), chase.balls), OPTS);
    expect(card.result).toEqual({ winner: "IND", summary: "IND won by 11 runs" });
  });

  it("scores equal at the end is a tie", () => {
    const chase = innings(2, "AUS");
    for (let i = 0; i < 12; i++) chase.add({ runs_bat: 1 });
    const card = buildScorecard(concat(firstInnings(1), chase.balls), OPTS);
    expect(card.result).toEqual({ winner: null, summary: "Match tied" });
  });

  it("is independent of input order (sorted by seq)", () => {
    const balls = firstInnings(2);
    const shuffled = [...balls].reverse();
    expect(buildScorecard(shuffled, OPTS)).toEqual(buildScorecard(balls, OPTS));
  });
});
