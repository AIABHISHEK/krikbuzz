import { totalRuns } from "./rules.js";
import type { Ball } from "./types.js";

/** Runs buckets for an over, in order. Matches the API contract and the DB CHECK. */
export const BUCKETS = ["0-5", "6-10", "11+"] as const;
export type Bucket = (typeof BUCKETS)[number];

export const POINTS_EXACT = 10;
export const POINTS_ADJACENT = 3;

export function isBucket(value: unknown): value is Bucket {
  return typeof value === "string" && (BUCKETS as readonly string[]).includes(value);
}

export function bucketFor(runs: number): Bucket {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

/** Total runs in one over, extras included. */
export function runsInOver(balls: readonly Ball[], innings: 1 | 2, overNo: number): number {
  return balls
    .filter((b) => b.innings === innings && b.over_no === overNo)
    .reduce((sum, b) => sum + totalRuns(b), 0);
}

/** 10 for the right bucket, 3 for an adjacent bucket on either side, 0 otherwise. */
export function pointsFor(predicted: Bucket, actualRuns: number): number {
  const distance = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(bucketFor(actualRuns)));
  if (distance === 0) return POINTS_EXACT;
  if (distance === 1) return POINTS_ADJACENT;
  return 0;
}
