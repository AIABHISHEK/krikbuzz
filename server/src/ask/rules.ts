import type { InningsFacts, MatchFacts } from "./facts.js";

/** Lower case, letters and digits only, single spaces: "Who's the top scorer?" -> "who s the top scorer". */
export function normalizeQuestion(question: string): string {
  return question
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (names: readonly string[]) =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
/** "2.0" -> "2 overs", "1.0" -> "1 over", "3.4" -> "3.4 overs". */
const overs = (o: string) => {
  const whole = o.replace(/\.0$/, "");
  return `${whole} ${whole === "1" ? "over" : "overs"}`;
};

function current(f: MatchFacts): InningsFacts | undefined {
  return f.innings.at(-1);
}

function notStarted(f: MatchFacts): string | null {
  return f.status === "not started" ? "This game hasn't started yet." : null;
}

function topScorer(f: MatchFacts): string {
  const [first, ...rest] = f.top_scorers;
  if (!first) return notStarted(f) ?? "Nobody has scored a run yet in this game.";
  if (rest.length === 0) return `${first.name}, with ${plural(first.runs, "run")} off ${plural(first.balls, "ball")} for ${first.team}.`;
  return `${list(f.top_scorers.map((b) => b.name))}, with ${plural(first.runs, "run")} each.`;
}

function bestBowling(f: MatchFacts): string {
  const [first, ...rest] = f.best_bowling;
  if (!first) return notStarted(f) ?? "No bowler has taken a wicket yet in this game.";
  const figures = `${first.wickets} for ${first.runs}`;
  if (rest.length === 0) return `${first.name}, ${figures} in ${overs(first.overs)} for ${first.team}.`;
  return `${list(f.best_bowling.map((b) => b.name))}, with ${figures} each.`;
}

function boundaries(f: MatchFacts, kind: "fours" | "sixes", one: string): string {
  const total = f.totals[kind];
  if (total === 0) return notStarted(f) ?? `No ${kind} yet in this game.`;
  const by = f.innings.filter((i) => i[kind] > 0).map((i) => `${i[kind]} by ${i.batting_team}`);
  return `${plural(total, one, kind)} in this game: ${list(by)}.`;
}

function scoreLine(i: InningsFacts): string {
  return `${i.batting_team} ${i.score}`;
}

function score(f: MatchFacts): string {
  const i = current(f);
  if (!i) return notStarted(f)!;
  if (f.result) return `${f.result}. ${f.innings.map(scoreLine).join(", ")}.`;
  const now = `${i.batting_team} are ${i.score} after ${overs(i.overs)}`;
  if (!i.chase) return `${now}.`;
  return `${now}, chasing ${i.chase.target}: ${plural(i.chase.runs_needed, "run")} needed off ${plural(i.chase.balls_left, "ball")}.`;
}

function needed(f: MatchFacts): string {
  const i = current(f);
  if (!i) return notStarted(f)!;
  if (f.result) return `${f.result}.`;
  if (!i.chase) return `No target yet: ${i.batting_team} are batting first, ${i.score} after ${overs(i.overs)}.`;
  return `${i.batting_team} need ${plural(i.chase.runs_needed, "run")} off ${plural(i.chase.balls_left, "ball")} to reach ${i.chase.target}.`;
}

/**
 * Questions answered by code, straight from the facts, with no AI call. Matching is
 * strict (whole question), so "top scorer for the Hawks" goes to the AI instead of
 * getting the wrong answer here.
 */
const RULES: { pattern: RegExp; answer: (f: MatchFacts) => string }[] = [
  {
    pattern: /^(who (is|s) )?(the )?(top|highest|leading) (run )?scorer( so far)?$|^who (has|s) (scored )?(got )?the most runs$|^most runs$/,
    answer: topScorer,
  },
  {
    pattern: /^(the )?best bowling( figures)?$|^(who (is|s) )?(the )?best bowler( so far)?$|^who (has|s) (taken )?(got )?the most wickets$|^most wickets$/,
    answer: bestBowling,
  },
  { pattern: /^how many sixes( have been hit| so far| in this game)?$|^sixes$/, answer: (f) => boundaries(f, "sixes", "six") },
  { pattern: /^how many fours( have been hit| so far| in this game)?$|^fours$/, answer: (f) => boundaries(f, "fours", "four") },
  { pattern: /^(what (is|s) )?(the )?score( now)?$/, answer: score },
  {
    pattern: /^what do they need( to win)?$|^what (is|s) needed$|^how many (runs )?(are |do they )?(needed|need)( to win)?$|^(what (is|s) )?(the )?target$/,
    answer: needed,
  },
];

/** The answer by code, or null if the question is not one of these. */
export function ruleAnswer(question: string, facts: MatchFacts): string | null {
  const q = normalizeQuestion(question);
  const rule = RULES.find((r) => r.pattern.test(q));
  return rule ? rule.answer(facts) : null;
}

/** Suggestions the web app shows; each is answered by a rule above (a test checks). */
export const SUGGESTED_QUESTIONS = ["Who is the top scorer?", "Best bowling figures", "How many sixes?", "What do they need?"];
