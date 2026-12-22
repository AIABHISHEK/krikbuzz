import { describe, expect, it } from "vitest";
import { BUCKETS, bucketFor, isBucket, pointsFor, runsInOver } from "../../src/scoring/predictions.js";
import { innings } from "./factory.js";

describe("buckets", () => {
  it("matches the API contract", () => {
    expect(BUCKETS).toEqual(["0-5", "6-10", "11+"]);
    expect(isBucket("6-10")).toBe(true);
    expect(isBucket("11-15")).toBe(false);
    expect(isBucket(7)).toBe(false);
  });

  it("places boundary values correctly", () => {
    expect(bucketFor(0)).toBe("0-5");
    expect(bucketFor(5)).toBe("0-5");
    expect(bucketFor(6)).toBe("6-10");
    expect(bucketFor(10)).toBe("6-10");
    expect(bucketFor(11)).toBe("11+");
    expect(bucketFor(36)).toBe("11+");
  });
});

describe("pointsFor", () => {
  it("gives 10 for the right bucket", () => {
    expect(pointsFor("0-5", 3)).toBe(10);
    expect(pointsFor("6-10", 10)).toBe(10);
    expect(pointsFor("11+", 20)).toBe(10);
  });

  it("gives 3 for an adjacent bucket on either side", () => {
    expect(pointsFor("6-10", 2)).toBe(3);
    expect(pointsFor("6-10", 14)).toBe(3);
    expect(pointsFor("0-5", 6)).toBe(3);
    expect(pointsFor("11+", 10)).toBe(3);
  });

  it("gives 0 when two buckets away", () => {
    expect(pointsFor("0-5", 11)).toBe(0);
    expect(pointsFor("11+", 5)).toBe(0);
  });
});

describe("runsInOver", () => {
  it("totals all runs in the over, extras included", () => {
    const inn = innings(1);
    for (let i = 0; i < 6; i++) inn.add({ runs_bat: 1 }); // over 0: 6
    inn.add({ runs_bat: 4 }); // over 1
    inn.add({ extras_type: "wide", extras_runs: 1 });
    inn.add({ extras_type: "noball", extras_runs: 1, runs_bat: 6 });
    inn.add({ extras_type: "bye", extras_runs: 2 });

    expect(runsInOver(inn.balls, 1, 0)).toBe(6);
    expect(runsInOver(inn.balls, 1, 1)).toBe(14);
    expect(runsInOver(inn.balls, 2, 0)).toBe(0);
  });
});
