import { BALLS_PER_OVER, oversFromBalls, requiredRunRate, runRate, strikeRate } from "./overs.js";
import { ballLabel, bowlerRuns, countsAsBallFaced, creditsBowler, isLegal, totalRuns } from "./rules.js";
import type { Ball, WicketKind } from "./types.js";

export const ALL_OUT_WICKETS = 10;

export interface BatterLine {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
  dismissal: { kind: WicketKind; bowler: string } | null;
}

export interface BowlerLine {
  name: string;
  legalBalls: number;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  economy: number | null; // null until the bowler has bowled a legal ball
  wides: number;
  noballs: number;
}

export interface FallOfWicket {
  wicket: number;
  runs: number;
  overs: string;
  player: string;
}

export interface Extras {
  wide: number;
  noball: number;
  bye: number;
  legbye: number;
  total: number;
}

export interface Chase {
  target: number;
  runsNeeded: number;
  ballsLeft: number;
  requiredRunRate: number | null;
}

export interface InningsScore {
  innings: 1 | 2;
  battingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: Extras;
  batters: BatterLine[];
  bowlers: BowlerLine[];
  fallOfWickets: FallOfWicket[];
  /** Balls of the latest over, for the "this over" strip. */
  currentOver: { seq: number; label: string }[];
  complete: boolean;
  chase: Chase | null;
}

export interface MatchResult {
  winner: string | null; // null for a tie
  summary: string;
}

export interface Scorecard {
  oversPerInnings: number;
  innings: InningsScore[];
  result: MatchResult | null;
}

export interface ScorecardOptions {
  oversPerInnings: number;
}

/**
 * Builds the full scorecard from the deliveries of one game, in seq order.
 * Pure: the same balls always give the same scorecard.
 */
export function buildScorecard(balls: readonly Ball[], { oversPerInnings }: ScorecardOptions): Scorecard {
  const ordered = [...balls].sort((a, b) => a.seq - b.seq);
  const first = ordered.filter((b) => b.innings === 1);
  const second = ordered.filter((b) => b.innings === 2);

  const innings: InningsScore[] = [];
  if (first.length) innings.push(buildInnings(1, first, oversPerInnings, null));
  if (second.length) {
    const target = (innings[0]?.runs ?? 0) + 1;
    innings.push(buildInnings(2, second, oversPerInnings, target));
  }

  return { oversPerInnings, innings, result: resultOf(innings) };
}

function buildInnings(
  inningsNo: 1 | 2,
  balls: readonly Ball[],
  oversPerInnings: number,
  target: number | null,
): InningsScore {
  const extras: Extras = { wide: 0, noball: 0, bye: 0, legbye: 0, total: 0 };
  const batters = new Map<string, BatterLine>();
  const bowlers = new Map<string, BowlerLine>();
  const fallOfWickets: FallOfWicket[] = [];
  // Runs charged per bowler per over, to count maidens.
  const overSpells = new Map<string, { bowler: string; legal: number; runs: number }>();

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;

  const batter = (name: string) => {
    let line = batters.get(name);
    if (!line) {
      line = { name, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, out: false, dismissal: null };
      batters.set(name, line);
    }
    return line;
  };
  const bowler = (name: string) => {
    let line = bowlers.get(name);
    if (!line) {
      line = { name, legalBalls: 0, overs: "0.0", maidens: 0, runs: 0, wickets: 0, economy: null, wides: 0, noballs: 0 };
      bowlers.set(name, line);
    }
    return line;
  };

  for (const ball of balls) {
    const legal = isLegal(ball);
    const striker = batter(ball.batter);
    batter(ball.non_striker); // keeps batting order by first appearance
    const bowl = bowler(ball.bowler);

    runs += totalRuns(ball);
    if (legal) legalBalls += 1;

    if (ball.extras_type) {
      extras[ball.extras_type] += ball.extras_runs;
      extras.total += ball.extras_runs;
    }

    striker.runs += ball.runs_bat;
    if (countsAsBallFaced(ball)) striker.balls += 1;
    if (ball.runs_bat === 4) striker.fours += 1;
    if (ball.runs_bat === 6) striker.sixes += 1;

    bowl.runs += bowlerRuns(ball);
    if (legal) bowl.legalBalls += 1;
    if (ball.extras_type === "wide") bowl.wides += 1;
    if (ball.extras_type === "noball") bowl.noballs += 1;

    const spellKey = `${ball.over_no}:${ball.bowler}`;
    const spell = overSpells.get(spellKey) ?? { bowler: ball.bowler, legal: 0, runs: 0 };
    spell.legal += legal ? 1 : 0;
    spell.runs += bowlerRuns(ball);
    overSpells.set(spellKey, spell);

    if (ball.wicket_kind) {
      wickets += 1;
      if (creditsBowler(ball.wicket_kind)) bowl.wickets += 1;
      const outName = ball.wicket_player ?? ball.batter;
      const out = batter(outName);
      out.out = true;
      out.dismissal = { kind: ball.wicket_kind, bowler: ball.bowler };
      fallOfWickets.push({ wicket: wickets, runs, overs: oversFromBalls(legalBalls), player: outName });
    }
  }

  for (const spell of overSpells.values()) {
    if (spell.legal === BALLS_PER_OVER && spell.runs === 0) bowler(spell.bowler).maidens += 1;
  }
  for (const line of batters.values()) line.strikeRate = strikeRate(line.runs, line.balls);
  for (const line of bowlers.values()) {
    line.overs = oversFromBalls(line.legalBalls);
    line.economy = line.legalBalls === 0 ? null : runRate(line.runs, line.legalBalls);
  }

  const maxBalls = oversPerInnings * BALLS_PER_OVER;
  const chased = target !== null && runs >= target;
  const complete = wickets >= ALL_OUT_WICKETS || legalBalls >= maxBalls || chased;

  const lastOver = balls.at(-1)?.over_no;
  const currentOver = balls
    .filter((b) => b.over_no === lastOver)
    .map((b) => ({ seq: b.seq, label: ballLabel(b) }));

  const chase: Chase | null =
    target === null
      ? null
      : {
          target,
          runsNeeded: Math.max(target - runs, 0),
          ballsLeft: Math.max(maxBalls - legalBalls, 0),
          requiredRunRate: requiredRunRate(target - runs, maxBalls - legalBalls),
        };

  return {
    innings: inningsNo,
    battingTeam: balls[0]!.batting_team,
    runs,
    wickets,
    legalBalls,
    overs: oversFromBalls(legalBalls),
    runRate: runRate(runs, legalBalls),
    extras,
    batters: [...batters.values()],
    bowlers: [...bowlers.values()],
    fallOfWickets,
    currentOver,
    complete,
    chase,
  };
}

function resultOf(innings: InningsScore[]): MatchResult | null {
  const [first, second] = innings;
  if (!first || !second?.complete || !second.chase) return null;

  if (second.runs >= second.chase.target) {
    const wicketsLeft = ALL_OUT_WICKETS - second.wickets;
    return { winner: second.battingTeam, summary: `${second.battingTeam} won by ${plural(wicketsLeft, "wicket")}` };
  }
  if (second.runs === first.runs) return { winner: null, summary: "Match tied" };
  const margin = first.runs - second.runs;
  return { winner: first.battingTeam, summary: `${first.battingTeam} won by ${plural(margin, "run")}` };
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}
