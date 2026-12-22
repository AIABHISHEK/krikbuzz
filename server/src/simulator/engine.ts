// Pure ball-by-ball game engine. No DB, no timers: the same state and random source
// always produce the same next delivery, and replaying stored balls rebuilds the state.
import { BALLS_PER_OVER } from "../scoring/overs.js";
import { isLegal, totalRuns } from "../scoring/rules.js";
import { ALL_OUT_WICKETS } from "../scoring/scorecard.js";
import type { Ball, ExtrasType, WicketKind } from "../scoring/types.js";
import { pickOne, pickWeighted, type Rng } from "./rng.js";
import { BOWLERS_PER_SIDE, bowlersOf, type Team } from "./teams.js";

/** A delivery before the database assigns its seq. */
export type DeliveryInput = Omit<Ball, "seq">;

export interface GameState {
  oversPerInnings: number;
  /** [batting first, batting second]. */
  order: readonly [Team, Team];
  innings: 1 | 2;
  runs: number;
  wickets: number;
  legalBalls: number;
  overNo: number;
  ballInOver: number;
  striker: string;
  nonStriker: string;
  /** Index into the batting team's players of the next batter in. */
  nextBatter: number;
  /** Bowler of the current over, null before its first ball. */
  bowler: string | null;
  lastOverBowler: string | null;
  bowlerOvers: Record<string, number>;
  /** Runs needed to win, set for the 2nd innings. */
  target: number | null;
  gameOver: boolean;
}

/** Teams alternate batting first: odd games team 0, even games team 1. */
export function initialState(teams: readonly [Team, Team], oversPerInnings: number, gameNo: number): GameState {
  const order: [Team, Team] = gameNo % 2 === 1 ? [teams[0], teams[1]] : [teams[1], teams[0]];
  return { ...freshInnings(order[0]), oversPerInnings, order, innings: 1, target: null, gameOver: false };
}

function freshInnings(batting: Team) {
  return {
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overNo: 0,
    ballInOver: 0,
    striker: batting.players[0]!,
    nonStriker: batting.players[1]!,
    nextBatter: 2,
    bowler: null,
    lastOverBowler: null,
    bowlerOvers: {},
  };
}

export function battingTeam(state: GameState): Team {
  return state.innings === 1 ? state.order[0] : state.order[1];
}

export function bowlingTeam(state: GameState): Team {
  return state.order[state.innings === 1 ? 1 : 0];
}

/** Max overs per bowler: 4 in a 20-over game, 1 in a 5-over game. */
export function maxOversPerBowler(oversPerInnings: number): number {
  return Math.ceil(oversPerInnings / BOWLERS_PER_SIDE);
}

function chooseBowler(state: GameState, rng: Rng): string {
  const bowlers = bowlersOf(bowlingTeam(state));
  const max = maxOversPerBowler(state.oversPerInnings);
  const notLast = bowlers.filter((b) => b !== state.lastOverBowler);
  const eligible = notLast.filter((b) => (state.bowlerOvers[b] ?? 0) < max);
  return pickOne(rng, eligible.length ? eligible : notLast);
}

// Outcome odds per delivery (relative weights), roughly T20-like.
type Outcome = "runs" | "wicket" | ExtrasType;
const OUTCOMES: readonly (readonly [Outcome, number])[] = [
  ["runs", 89.5],
  ["wicket", 4.5],
  ["wide", 3],
  ["noball", 1],
  ["legbye", 1.5],
  ["bye", 0.5],
];
const RUNS: readonly (readonly [number, number])[] = [
  [0, 35],
  [1, 33],
  [2, 8],
  [3, 1],
  [4, 11],
  [6, 5],
];
const WICKETS: readonly (readonly [WicketKind, number])[] = [
  ["caught", 55],
  ["bowled", 20],
  ["lbw", 12],
  ["run out", 8],
  ["stumped", 4],
  ["hit wicket", 1],
];

/** Generates the next delivery. Throws if the game is already over. */
export function nextDelivery(state: GameState, rng: Rng): DeliveryInput {
  if (state.gameOver) throw new Error("Game is over");

  const base = {
    innings: state.innings,
    over_no: state.overNo,
    ball_in_over: state.ballInOver,
    batting_team: battingTeam(state).name,
    batter: state.striker,
    non_striker: state.nonStriker,
    bowler: state.bowler ?? chooseBowler(state, rng),
    runs_bat: 0,
    extras_type: null as ExtrasType | null,
    extras_runs: 0,
    wicket_kind: null as WicketKind | null,
    wicket_player: null as string | null,
  };

  switch (pickWeighted(rng, OUTCOMES)) {
    case "runs":
      base.runs_bat = pickWeighted(rng, RUNS);
      break;
    case "wicket": {
      const kind = pickWeighted(rng, WICKETS);
      base.wicket_kind = kind;
      // Either batter can be run out; every other dismissal is the striker's.
      base.wicket_player = kind === "run out" && rng() < 0.5 ? state.nonStriker : state.striker;
      break;
    }
    case "wide":
      base.extras_type = "wide";
      base.extras_runs = rng() < 0.05 ? 5 : 1;
      break;
    case "noball":
      base.extras_type = "noball";
      base.extras_runs = 1;
      base.runs_bat = pickWeighted(rng, [
        [0, 50],
        [1, 30],
        [4, 15],
        [6, 5],
      ]);
      break;
    case "bye":
      base.extras_type = "bye";
      base.extras_runs = pickWeighted(rng, [
        [1, 60],
        [2, 20],
        [4, 20],
      ]);
      break;
    case "legbye":
      base.extras_type = "legbye";
      base.extras_runs = pickWeighted(rng, [
        [1, 75],
        [2, 15],
        [4, 10],
      ]);
      break;
  }

  return { ...base, is_legal: isLegal(base) };
}

/** Runs the batters physically ran (boundaries and penalty runs are not run). */
function runsRan(ball: DeliveryInput): number {
  const ran = (n: number) => (n === 4 || n === 6 ? 0 : n);
  switch (ball.extras_type) {
    case "wide":
      return ran(ball.extras_runs - 1);
    case "bye":
    case "legbye":
      return ran(ball.extras_runs);
    default:
      return ran(ball.runs_bat);
  }
}

/** Applies one delivery and returns the new state (the input is not changed). */
export function applyBall(prev: GameState, ball: DeliveryInput): GameState {
  if (prev.gameOver) throw new Error("Game is over");
  const s: GameState = { ...prev, bowlerOvers: { ...prev.bowlerOvers } };

  s.bowler = ball.bowler;
  s.runs += totalRuns(ball);

  if (runsRan(ball) % 2 === 1) [s.striker, s.nonStriker] = [s.nonStriker, s.striker];

  if (ball.wicket_kind) {
    s.wickets += 1;
    if (s.wickets < ALL_OUT_WICKETS) {
      const incoming = battingTeam(s).players[s.nextBatter]!;
      s.nextBatter += 1;
      // The new batter takes the dismissed batter's place.
      if (ball.wicket_player === s.nonStriker) s.nonStriker = incoming;
      else s.striker = incoming;
    }
  }

  if (isLegal(ball)) {
    s.legalBalls += 1;
    s.ballInOver += 1;
    if (s.ballInOver === BALLS_PER_OVER) {
      s.bowlerOvers[ball.bowler] = (s.bowlerOvers[ball.bowler] ?? 0) + 1;
      s.lastOverBowler = ball.bowler;
      s.bowler = null;
      s.overNo += 1;
      s.ballInOver = 0;
      [s.striker, s.nonStriker] = [s.nonStriker, s.striker];
    }
  }

  const inningsOver =
    s.wickets >= ALL_OUT_WICKETS ||
    s.legalBalls >= s.oversPerInnings * BALLS_PER_OVER ||
    (s.target !== null && s.runs >= s.target);

  if (!inningsOver) return s;
  if (s.innings === 2) return { ...s, gameOver: true };
  return { ...s, ...freshInnings(s.order[1]), innings: 2, target: s.runs + 1 };
}

/** Rebuilds the state of a game from its stored deliveries (in seq order). */
export function stateFromBalls(
  teams: readonly [Team, Team],
  oversPerInnings: number,
  gameNo: number,
  balls: readonly DeliveryInput[],
): GameState {
  return balls.reduce(applyBall, initialState(teams, oversPerInnings, gameNo));
}
