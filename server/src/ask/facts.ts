import { buildScorecard, type Ball, type BatterLine, type InningsScore, type WicketKind } from "../scoring/index.js";

/**
 * Everything Ask the match may answer from: one game, worked out from its stored balls
 * by the same scoring code as the scorecard. Totals and leaders are worked out here, so
 * the AI never has to add anything up (and the guard can refuse any number not in here).
 */
export interface MatchFacts {
  match: string;
  game: number;
  overs_per_innings: number;
  status: "not started" | "in progress" | "finished";
  result: string | null;
  innings: InningsFacts[];
  totals: { runs: number; wickets: number; fours: number; sixes: number; extras: number };
  top_scorers: { name: string; team: string; runs: number; balls: number }[];
  best_bowling: { name: string; team: string; wickets: number; runs: number; overs: string }[];
}

export interface InningsFacts {
  innings: 1 | 2;
  batting_team: string;
  bowling_team: string;
  score: string;
  runs: number;
  wickets: number;
  overs: string;
  run_rate: number;
  complete: boolean;
  fours: number;
  sixes: number;
  extras: { total: number; wides: number; no_balls: number; byes: number; leg_byes: number };
  batters: {
    name: string;
    runs: number;
    balls: number;
    fours: number;
    sixes: number;
    strike_rate: number;
    status: string;
  }[];
  bowlers: {
    name: string;
    overs: string;
    maidens: number;
    runs: number;
    wickets: number;
    economy: number | null;
    wides: number;
    no_balls: number;
  }[];
  fall_of_wickets: { wicket: number; score: number; overs: string; player: string }[];
  /** `over_number` counts from 1: the first over is 1. */
  runs_per_over: { over_number: number; runs: number; wickets: number }[];
  chase: { target: number; runs_needed: number; balls_left: number; required_run_rate: number | null } | null;
}

export interface MatchInfo {
  title: string;
  teamA: string;
  teamB: string;
  oversPerInnings: number;
}

const DISMISSAL: Record<WicketKind, (bowler: string) => string> = {
  bowled: (b) => `bowled by ${b}`,
  caught: (b) => `caught off ${b}`,
  lbw: (b) => `lbw to ${b}`,
  stumped: (b) => `stumped off ${b}`,
  "hit wicket": (b) => `hit wicket off ${b}`,
  "run out": () => "run out",
};

function batterStatus(b: BatterLine): string {
  if (!b.dismissal) return "not out";
  return DISMISSAL[b.dismissal.kind](b.dismissal.bowler);
}

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

function overRuns(balls: readonly Ball[], innings: 1 | 2) {
  const overs = new Map<number, { runs: number; wickets: number }>();
  for (const b of balls) {
    if (b.innings !== innings) continue;
    const over = overs.get(b.over_no) ?? { runs: 0, wickets: 0 };
    over.runs += b.runs_bat + b.extras_runs;
    if (b.wicket_kind) over.wickets += 1;
    overs.set(b.over_no, over);
  }
  return [...overs.entries()].sort(([a], [b]) => a - b).map(([no, o]) => ({ over_number: no + 1, ...o }));
}

function inningsFacts(inn: InningsScore, balls: readonly Ball[], match: MatchInfo): InningsFacts {
  const bowlingTeam = inn.battingTeam === match.teamA ? match.teamB : match.teamA;
  return {
    innings: inn.innings,
    batting_team: inn.battingTeam,
    bowling_team: bowlingTeam,
    score: `${inn.runs}/${inn.wickets}`,
    runs: inn.runs,
    wickets: inn.wickets,
    overs: inn.overs,
    run_rate: round(inn.runRate, 2),
    complete: inn.complete,
    fours: inn.batters.reduce((n, b) => n + b.fours, 0),
    sixes: inn.batters.reduce((n, b) => n + b.sixes, 0),
    extras: {
      total: inn.extras.total,
      wides: inn.extras.wide,
      no_balls: inn.extras.noball,
      byes: inn.extras.bye,
      leg_byes: inn.extras.legbye,
    },
    batters: inn.batters.map((b) => ({
      name: b.name,
      runs: b.runs,
      balls: b.balls,
      fours: b.fours,
      sixes: b.sixes,
      strike_rate: round(b.strikeRate, 2),
      status: batterStatus(b),
    })),
    bowlers: inn.bowlers.map((b) => ({
      name: b.name,
      overs: b.overs,
      maidens: b.maidens,
      runs: b.runs,
      wickets: b.wickets,
      economy: b.economy === null ? null : round(b.economy, 2),
      wides: b.wides,
      no_balls: b.noballs,
    })),
    fall_of_wickets: inn.fallOfWickets.map((f) => ({ wicket: f.wicket, score: f.runs, overs: f.overs, player: f.player })),
    runs_per_over: overRuns(balls, inn.innings),
    chase: inn.chase
      ? {
          target: inn.chase.target,
          runs_needed: inn.chase.runsNeeded,
          balls_left: inn.chase.ballsLeft,
          required_run_rate: inn.chase.requiredRunRate === null ? null : round(inn.chase.requiredRunRate, 2),
        }
      : null,
  };
}

/** All that tie on `rank` for the best value, ordered by `then`. */
function leaders<T>(items: readonly T[], rank: (a: T, b: T) => number, then: (a: T, b: T) => number = () => 0): T[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => rank(a, b) || then(a, b));
  return sorted.filter((x) => rank(x, sorted[0]!) === 0);
}

export function matchFacts(match: MatchInfo, gameNo: number, balls: readonly Ball[]): MatchFacts {
  const card = buildScorecard(balls, { oversPerInnings: match.oversPerInnings });
  const innings = card.innings.map((inn) => inningsFacts(inn, balls, match));

  const batters = innings.flatMap((i) => i.batters.map((b) => ({ ...b, team: i.batting_team })));
  const bowlers = innings.flatMap((i) => i.bowlers.map((b) => ({ ...b, team: i.bowling_team })));
  const topScorers = leaders(
    batters.filter((b) => b.balls > 0 || b.runs > 0),
    (a, b) => b.runs - a.runs,
    (a, b) => a.balls - b.balls,
  ).map((b) => ({ name: b.name, team: b.team, runs: b.runs, balls: b.balls }));
  const bestBowling = leaders(
    bowlers.filter((b) => b.wickets > 0),
    (a, b) => b.wickets - a.wickets || a.runs - b.runs,
  ).map((b) => ({ name: b.name, team: b.team, wickets: b.wickets, runs: b.runs, overs: b.overs }));

  return {
    match: match.title,
    game: gameNo,
    overs_per_innings: match.oversPerInnings,
    status: balls.length === 0 ? "not started" : card.result ? "finished" : "in progress",
    result: card.result?.summary ?? null,
    innings,
    totals: {
      runs: innings.reduce((n, i) => n + i.runs, 0),
      wickets: innings.reduce((n, i) => n + i.wickets, 0),
      fours: innings.reduce((n, i) => n + i.fours, 0),
      sixes: innings.reduce((n, i) => n + i.sixes, 0),
      extras: innings.reduce((n, i) => n + i.extras.total, 0),
    },
    top_scorers: topScorers,
    best_bowling: bestBowling,
  };
}

/** The people the facts name; an answer may name only these. */
export function peopleInFacts(facts: MatchFacts): string[] {
  return facts.innings.flatMap((i) => [
    ...i.batters.map((b) => b.name),
    ...i.bowlers.map((b) => b.name),
    ...i.fall_of_wickets.map((f) => f.player),
  ]);
}
