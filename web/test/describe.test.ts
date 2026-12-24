import { describe, expect, it } from "vitest";
import type { BallMessage } from "../src/api/types";
import { chipKind, chipLabel, chipName, outcomeText, overBall } from "../src/live/describe";
import { feedRows } from "../src/live/feed";
import { makeBalls } from "./live-helpers";

const [base] = makeBalls([0]);
const ball = (over: Partial<BallMessage>): BallMessage => ({ ...base!, ...over });

describe("ball wording", () => {
  it.each([
    [{ runs_bat: 0 }, "dot", "•", "Dot ball", "no run"],
    [{ runs_bat: 1 }, "run", "1", "1 run", "1 run"],
    [{ runs_bat: 4 }, "four", "4", "Four", "four"],
    [{ runs_bat: 6 }, "six", "6", "Six", "six"],
    [{ wicket_kind: "bowled" as const, wicket_player: "Arin Vale" }, "wicket", "W", "Wicket, bowled", "out, bowled"],
    [{ extras_type: "wide" as const, extras_runs: 1, is_legal: false }, "extra", "wd", "Wide", "wide"],
    [{ extras_type: "noball" as const, extras_runs: 1, runs_bat: 2, is_legal: false }, "extra", "nb+2", "No-ball, 2 runs off the bat", "no-ball, 2 runs off the bat"],
    [{ extras_type: "legbye" as const, extras_runs: 2 }, "extra", "2lb", "2 leg byes", "2 leg byes"],
  ])("%o", (over, kind, label, name, outcome) => {
    const b = ball(over);
    expect(chipKind(b)).toBe(kind);
    expect(chipLabel(b)).toBe(label);
    expect(chipName(b)).toBe(name);
    expect(outcomeText(b)).toBe(outcome);
  });

  it("names the non-striker in a run out", () => {
    expect(outcomeText(ball({ wicket_kind: "run out", wicket_player: "Kabir Stone" }))).toBe("Kabir Stone out, run out");
  });

  it("writes over.ball the cricket way", () => {
    expect(overBall(ball({ over_no: 3, ball_in_over: 3 }))).toBe("3.4");
  });
});

describe("feedRows", () => {
  it("adds an end-of-over note after the sixth legal ball and an innings break", () => {
    const first = makeBalls([1, 1, 1, 1, 1, 4]);
    const second = makeBalls([2], { innings: 2, startSeq: 7, team: "Highland Hawks" });
    const notes = feedRows([...first, ...second]).filter((r) => r.kind === "note").map((r) => (r.kind === "note" ? r.text : ""));
    expect(notes).toEqual([
      "End of over 1: 9 runs, Coastal Cyclones 9/0",
      "Innings break: Coastal Cyclones 9/0. Highland Hawks need 10 runs to win.",
    ]);
  });
});
