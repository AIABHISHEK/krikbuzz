import { describe, expect, it } from "vitest";
import { oversFromBalls, requiredRunRate, runRate, strikeRate } from "../../src/scoring/overs.js";
import { ballLabel, bowlerRuns, countsAsBallFaced, creditsBowler, isLegal, totalRuns } from "../../src/scoring/rules.js";
import { innings } from "./factory.js";

describe("delivery rules", () => {
  const { add } = innings(1);

  it("wides and no-balls are not legal; byes and leg byes are", () => {
    expect(isLegal({ extras_type: null })).toBe(true);
    expect(isLegal({ extras_type: "wide" })).toBe(false);
    expect(isLegal({ extras_type: "noball" })).toBe(false);
    expect(isLegal({ extras_type: "bye" })).toBe(true);
    expect(isLegal({ extras_type: "legbye" })).toBe(true);
  });

  it("team total includes all extras", () => {
    expect(totalRuns(add({ runs_bat: 4 }))).toBe(4);
    expect(totalRuns(add({ extras_type: "noball", extras_runs: 1, runs_bat: 6 }))).toBe(7);
    expect(totalRuns(add({ extras_type: "wide", extras_runs: 5 }))).toBe(5);
  });

  it("byes and leg byes are not charged to the bowler", () => {
    expect(bowlerRuns(add({ extras_type: "bye", extras_runs: 4 }))).toBe(0);
    expect(bowlerRuns(add({ extras_type: "legbye", extras_runs: 1 }))).toBe(0);
    expect(bowlerRuns(add({ extras_type: "wide", extras_runs: 1 }))).toBe(1);
    expect(bowlerRuns(add({ extras_type: "noball", extras_runs: 1, runs_bat: 2 }))).toBe(3);
  });

  it("a no-ball counts as a ball faced; a wide does not", () => {
    expect(countsAsBallFaced({ extras_type: "noball" })).toBe(true);
    expect(countsAsBallFaced({ extras_type: "wide" })).toBe(false);
    expect(countsAsBallFaced({ extras_type: "bye" })).toBe(true);
  });

  it("run outs do not count to the bowler", () => {
    expect(creditsBowler("bowled")).toBe(true);
    expect(creditsBowler("caught")).toBe(true);
    expect(creditsBowler("run out")).toBe(false);
    expect(creditsBowler(null)).toBe(false);
  });

  it("labels balls for the feed", () => {
    expect(ballLabel(add())).toBe("•");
    expect(ballLabel(add({ runs_bat: 6 }))).toBe("6");
    expect(ballLabel(add({ wicket_kind: "bowled", wicket_player: "A" }))).toBe("W");
    expect(ballLabel(add({ extras_type: "wide", extras_runs: 1 }))).toBe("wd");
    expect(ballLabel(add({ extras_type: "wide", extras_runs: 5 }))).toBe("5wd");
    expect(ballLabel(add({ extras_type: "noball", extras_runs: 1, runs_bat: 4 }))).toBe("nb+4");
    expect(ballLabel(add({ extras_type: "legbye", extras_runs: 2 }))).toBe("2lb");
  });
});

describe("overs and rates", () => {
  it("formats legal balls as overs", () => {
    expect(oversFromBalls(0)).toBe("0.0");
    expect(oversFromBalls(5)).toBe("0.5");
    expect(oversFromBalls(6)).toBe("1.0");
    expect(oversFromBalls(15)).toBe("2.3");
  });

  it("run rate is 0 with no balls and rounds to 2 decimals", () => {
    expect(runRate(0, 0)).toBe(0);
    expect(runRate(4, 1)).toBe(24);
    expect(runRate(10, 7)).toBe(8.57);
  });

  it("required run rate is null when no balls are left", () => {
    expect(requiredRunRate(12, 12)).toBe(6);
    expect(requiredRunRate(5, 0)).toBeNull();
    expect(requiredRunRate(-3, 6)).toBe(0);
  });

  it("strike rate per 100 balls", () => {
    expect(strikeRate(0, 0)).toBe(0);
    expect(strikeRate(50, 40)).toBe(125);
  });
});
