import type { InningsFacts, MatchFacts } from "../ask/facts.js";
import { oversText } from "../scoring/index.js";

export type HighlightKind =
  | "top_scorer"
  | "best_bowling"
  | "no_wickets"
  | "biggest_over"
  | "key_wicket"
  | "boundaries"
  | "extras"
  | "run_rate";

/** A highlight worked out by code, already worded, every number taken from the facts. */
export interface Highlight {
  kind: HighlightKind;
  text: string;
}

/** What an innings summary may say: that innings' facts, plus candidate highlights in order of interest. */
export interface SummaryFacts {
  match: string;
  game: number;
  innings: 1 | 2;
  batting_team: string;
  bowling_team: string;
  score: string;
  overs: string;
  run_rate: number;
  /** After the 1st innings: what the other side needs. */
  target_to_win: number | null;
  /** In the 2nd innings: what this side was chasing. */
  chasing: number | null;
  /** After the 2nd innings: "Highland Hawks won by 9 wickets". */
  result: string | null;
  facts: InningsFacts;
  candidates: Highlight[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function candidatesFor(i: InningsFacts): Highlight[] {
  const out: Highlight[] = [];
  const batted = i.batters.filter((b) => b.balls > 0 || b.runs > 0);
  const top = [...batted].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  if (top && top.runs > 0) {
    const notOut = top.status === "not out" ? ", not out" : "";
    out.push({ kind: "top_scorer", text: `${top.name} top-scored with ${top.runs} off ${plural(top.balls, "ball")}${notOut}.` });
  }

  const best = i.bowlers.filter((b) => b.wickets > 0).sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  if (best) {
    out.push({ kind: "best_bowling", text: `${best.name} took ${best.wickets} for ${best.runs} in ${oversText(best.overs)}.` });
  } else {
    out.push({ kind: "no_wickets", text: `${i.batting_team} lost no wickets.` });
  }

  const biggest = [...i.runs_per_over].sort((a, b) => b.runs - a.runs || a.over_number - b.over_number)[0];
  if (biggest && biggest.runs > 0) {
    const wickets = biggest.wickets > 0 ? ` and ${plural(biggest.wickets, "wicket")}` : "";
    out.push({ kind: "biggest_over", text: `Over ${biggest.over_number} was the biggest: ${plural(biggest.runs, "run")}${wickets}.` });
  }

  // The top scorer's dismissal if they were out, otherwise the first wicket.
  const fall = i.fall_of_wickets.find((f) => f.player === top?.name) ?? i.fall_of_wickets[0];
  if (fall) {
    const runs = i.batters.find((b) => b.name === fall.player)?.runs ?? 0;
    out.push({
      kind: "key_wicket",
      text: `${fall.player} was out for ${runs}, with the score on ${fall.score} after ${oversText(fall.overs)}.`,
    });
  }

  out.push({
    kind: "boundaries",
    text: i.fours + i.sixes === 0 ? "No boundaries were hit." : `${plural(i.fours, "four")} and ${plural(i.sixes, "six", "sixes")}.`,
  });
  if (i.extras.total > 0) {
    const wides = i.extras.wides > 0 ? `, ${plural(i.extras.wides, "wide")} among them` : "";
    out.push({ kind: "extras", text: `${plural(i.extras.total, "extra")} given away${wides}.` });
  }
  out.push({ kind: "run_rate", text: `Run rate ${i.run_rate}.` });
  return out;
}

/** The facts for one finished innings of a game, or null if it has not been played. */
export function summaryFacts(match: MatchFacts, innings: 1 | 2): SummaryFacts | null {
  const i = match.innings.find((x) => x.innings === innings);
  if (!i) return null;
  return {
    match: match.match,
    game: match.game,
    innings,
    batting_team: i.batting_team,
    bowling_team: i.bowling_team,
    score: i.score,
    overs: i.overs,
    run_rate: i.run_rate,
    target_to_win: innings === 1 ? i.runs + 1 : null,
    chasing: innings === 2 ? (i.chase?.target ?? null) : null,
    result: innings === 2 ? match.result : null,
    facts: i,
    candidates: candidatesFor(i),
  };
}

/** The summary when the AI is off, failing or not trusted: a score line and the first 3 candidates. */
export function templateSummary(f: SummaryFacts): { summary: string; highlights: [string, string, string] } {
  const made = `${f.batting_team} made ${f.score} in ${oversText(f.overs)}`;
  const summary =
    f.innings === 1
      ? `${made}. ${f.bowling_team} need ${f.target_to_win} to win.`
      : f.result
        ? `${f.result}. ${made}${f.chasing !== null ? `, chasing ${f.chasing}` : ""}.`
        : `${made}.`;
  const [a, b, c] = f.candidates.map((h) => h.text);
  return { summary, highlights: [a!, b!, c!] };
}

/** The people an innings summary may name. */
export function peopleInSummary(f: SummaryFacts): string[] {
  return [
    ...f.facts.batters.map((b) => b.name),
    ...f.facts.bowlers.map((b) => b.name),
    ...f.facts.fall_of_wickets.map((w) => w.player),
  ];
}
