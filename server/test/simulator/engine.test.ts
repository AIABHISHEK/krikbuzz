import { describe, expect, it } from "vitest";
import { buildScorecard } from "../../src/scoring/scorecard.js";
import type { Ball } from "../../src/scoring/types.js";
import {
  applyBall,
  initialState,
  maxOversPerBowler,
  nextDelivery,
  stateFromBalls,
  type GameState,
} from "../../src/simulator/engine.js";
import { seededRng } from "../../src/simulator/rng.js";
import { DEMO_TEAMS } from "../../src/simulator/teams.js";

const OVERS = 5;

/** Plays one full game and records the state after every ball. */
function playGame(seed: number, gameNo = 1, overs = OVERS) {
  const rng = seededRng(seed);
  let state = initialState(DEMO_TEAMS, overs, gameNo);
  const balls: Ball[] = [];
  const states: GameState[] = [state];
  while (!state.gameOver) {
    if (balls.length > 2000) throw new Error("game did not finish");
    const delivery = nextDelivery(state, rng);
    balls.push({ ...delivery, seq: balls.length + 1 });
    state = applyBall(state, delivery);
    states.push(state);
  }
  return { balls, states, final: state };
}

const SEEDS = Array.from({ length: 300 }, (_, i) => i + 1);

describe("simulator engine", () => {
  it("is deterministic for a seed", () => {
    expect(playGame(42).balls).toEqual(playGame(42).balls);
    expect(playGame(42).balls).not.toEqual(playGame(43).balls);
  });

  it("always finishes a game with two complete innings and a result", () => {
    for (const seed of SEEDS) {
      const { balls } = playGame(seed);
      const card = buildScorecard(balls, { oversPerInnings: OVERS });
      expect(card.innings).toHaveLength(2);
      expect(card.innings.every((i) => i.complete)).toBe(true);
      expect(card.result).not.toBeNull();
    }
  });

  it("numbers overs and balls consistently with legal deliveries", () => {
    for (const seed of SEEDS) {
      const { balls } = playGame(seed);
      for (const inningsNo of [1, 2] as const) {
        let legal = 0;
        for (const b of balls.filter((x) => x.innings === inningsNo)) {
          expect(b.over_no).toBe(Math.floor(legal / 6));
          expect(b.ball_in_over).toBe(legal % 6);
          if (b.is_legal) legal += 1;
        }
        expect(legal).toBeLessThanOrEqual(OVERS * 6);
      }
    }
  });

  it("keeps one bowler per over, never two overs in a row, within the per-bowler limit", () => {
    const max = maxOversPerBowler(OVERS);
    for (const seed of SEEDS) {
      const { balls } = playGame(seed);
      for (const inningsNo of [1, 2] as const) {
        const overs = new Map<number, Set<string>>();
        for (const b of balls.filter((x) => x.innings === inningsNo)) {
          overs.set(b.over_no, (overs.get(b.over_no) ?? new Set()).add(b.bowler));
        }
        const byOver = [...overs.entries()].sort(([a], [b]) => a - b).map(([, set]) => [...set]);
        byOver.forEach((names) => expect(names).toHaveLength(1));
        for (let i = 1; i < byOver.length; i++) expect(byOver[i]![0]).not.toBe(byOver[i - 1]![0]);
        const counts = new Map<string, number>();
        byOver.forEach(([name]) => counts.set(name!, (counts.get(name!) ?? 0) + 1));
        for (const n of counts.values()) expect(n).toBeLessThanOrEqual(max);
      }
    }
  });

  it("ends the chase on the ball the target is reached", () => {
    for (const seed of SEEDS) {
      const { balls } = playGame(seed);
      const card = buildScorecard(balls, { oversPerInnings: OVERS });
      const second = card.innings[1]!;
      if (second.runs < second.chase!.target) continue; // defended
      const withoutLast = buildScorecard(balls.slice(0, -1), { oversPerInnings: OVERS }).innings[1]!;
      expect(withoutLast.runs).toBeLessThan(second.chase!.target);
    }
  });

  it("never sends back a dismissed batter, uses at most 11 batters", () => {
    for (const seed of SEEDS) {
      const { balls } = playGame(seed);
      for (const inningsNo of [1, 2] as const) {
        const out = new Set<string>();
        const seen = new Set<string>();
        for (const b of balls.filter((x) => x.innings === inningsNo)) {
          expect(out.has(b.batter)).toBe(false);
          expect(out.has(b.non_striker)).toBe(false);
          expect(b.batter).not.toBe(b.non_striker);
          seen.add(b.batter).add(b.non_striker);
          if (b.wicket_player) out.add(b.wicket_player);
        }
        expect(seen.size).toBeLessThanOrEqual(11);
      }
    }
  });

  it("only produces outcomes the scoring engine models", () => {
    for (const seed of SEEDS) {
      for (const b of playGame(seed).balls) {
        if (b.wicket_kind) {
          expect(b.is_legal).toBe(true);
          expect(b.runs_bat + b.extras_runs).toBe(0);
        }
        if (b.extras_type === "wide" || b.extras_type === "bye" || b.extras_type === "legbye") {
          expect(b.runs_bat).toBe(0);
        }
        if (b.extras_type === "noball") expect(b.extras_runs).toBe(1);
      }
    }
  });

  it("rebuilds the exact state from stored balls at any point (restart recovery)", () => {
    for (const seed of SEEDS.slice(0, 50)) {
      const { balls, states } = playGame(seed);
      for (let k = 0; k <= balls.length; k += 7) {
        expect(stateFromBalls(DEMO_TEAMS, OVERS, 1, balls.slice(0, k))).toEqual(states[k]);
      }
    }
  });

  it("alternates which team bats first between games", () => {
    expect(playGame(1, 1).balls[0]!.batting_team).toBe(DEMO_TEAMS[0].name);
    expect(playGame(1, 2).balls[0]!.batting_team).toBe(DEMO_TEAMS[1].name);
  });

  it("refuses to bowl after the game is over", () => {
    const { final } = playGame(7);
    expect(() => nextDelivery(final, seededRng(1))).toThrow("Game is over");
  });
});
