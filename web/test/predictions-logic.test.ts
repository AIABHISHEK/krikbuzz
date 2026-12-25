import { buildScorecard } from "@scoring";
import { describe, expect, it } from "vitest";
import type { BallMessage } from "../src/api/types";
import { openOver, outcomeOf, overInProgress } from "../src/live/predictions";
import { makeBalls } from "./live-helpers";

const card = (balls: BallMessage[]) => buildScorecard(balls, { oversPerInnings: 2 });
const ones = (n: number, opts = {}) => makeBalls(Array.from({ length: n }, () => 1), { game: 3, ...opts });

describe("openOver", () => {
  it("is the first over before any ball", () => {
    expect(openOver(3, [], card([]))).toEqual({ gameNo: 3, innings: 1, over: 0 });
  });

  it("is the next over while one is being bowled, and right after it ends", () => {
    const mid = ones(2);
    expect(openOver(3, mid, card(mid))).toEqual({ gameNo: 3, innings: 1, over: 1 });
    expect(overInProgress(3, mid, card(mid))).toEqual({ gameNo: 3, innings: 1, over: 0 });
    const ended = ones(6);
    expect(openOver(3, ended, card(ended))).toEqual({ gameNo: 3, innings: 1, over: 1 });
    expect(overInProgress(3, ended, card(ended))).toBeNull();
  });

  it("is the 2nd innings' first over during the last over of the 1st", () => {
    const last = ones(8);
    expect(openOver(3, last, card(last))).toEqual({ gameNo: 3, innings: 2, over: 0 });
  });

  it("has nothing open in the last over of the chase, and the next game after a result", () => {
    const first = ones(12);
    const chase = makeBalls([1, 1, 1, 1, 1, 1, 1], { game: 3, innings: 2, startSeq: 13, team: "Highland Hawks" });
    expect(openOver(3, [...first, ...chase], card([...first, ...chase]))).toBeNull();
    const won = makeBalls([6, 6, 1], { game: 3, innings: 2, startSeq: 13, team: "Highland Hawks" });
    const all = [...first, ...won];
    expect(card(all).result).not.toBeNull();
    expect(openOver(3, all, card(all))).toEqual({ gameNo: 4, innings: 1, over: 0 });
  });
});

describe("outcomeOf", () => {
  const p = (over: number, bucket: "0-5" | "6-10" | "11+" = "6-10", innings: 1 | 2 = 1) => ({ gameNo: 3, innings, over, bucket });

  it("is waiting, then locked, then scored with the server's points", () => {
    expect(outcomeOf(p(0), 3, [], card([])).state).toBe("waiting");
    const two = ones(2);
    expect(outcomeOf(p(0), 3, two, card(two)).state).toBe("locked");
    const six = ones(6);
    expect(outcomeOf(p(0), 3, six, card(six))).toEqual({ state: "scored", runs: 6, points: 10 });
    expect(outcomeOf(p(0, "0-5"), 3, six, card(six))).toEqual({ state: "scored", runs: 6, points: 3 });
  });

  it("knows an over that was never bowled", () => {
    const first = ones(12);
    const won = makeBalls([6, 6, 1], { game: 3, innings: 2, startSeq: 13, team: "Highland Hawks" });
    const all = [...first, ...won];
    expect(outcomeOf(p(1, "0-5", 2), 3, all, card(all))).toEqual({ state: "notBowled" });
  });

  it("is waiting for a prediction on another game", () => {
    const six = ones(6);
    expect(outcomeOf({ ...p(0), gameNo: 4 }, 3, six, card(six)).state).toBe("waiting");
  });
});
