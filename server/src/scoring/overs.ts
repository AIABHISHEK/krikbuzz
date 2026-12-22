export const BALLS_PER_OVER = 6;

/** 15 legal balls is "2.3" overs. */
export function oversFromBalls(legalBalls: number): string {
  return `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Runs per over, to 2 decimals. 0 before the first legal ball. */
export function runRate(runs: number, legalBalls: number): number {
  return legalBalls === 0 ? 0 : round2((runs * BALLS_PER_OVER) / legalBalls);
}

/** Runs per over needed to win. null when no balls are left. */
export function requiredRunRate(runsNeeded: number, ballsLeft: number): number | null {
  if (ballsLeft <= 0) return null;
  return round2((Math.max(runsNeeded, 0) * BALLS_PER_OVER) / ballsLeft);
}

/** Runs per 100 balls, to 2 decimals. 0 with no balls faced. */
export function strikeRate(runs: number, balls: number): number {
  return balls === 0 ? 0 : round2((runs * 100) / balls);
}
