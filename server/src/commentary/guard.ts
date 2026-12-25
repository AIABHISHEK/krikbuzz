import { peopleIn, type BallFacts } from "./facts.js";

export const MAX_LINE_LENGTH = 160;

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, nought: 0, nil: 0,
  one: 1, single: 1, two: 2, couple: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90, hundred: 100,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  once: 1, twice: 2, thrice: 3,
};

/** Words that claim a stat or history one ball cannot show. */
const STAT_CLAIMS =
  /\b(hat-?trick|century|centuries|half-century|milestone|record|career|average|economy|strike rate|maiden|duck|personal best|best ever|so far|previous|earlier|again|another|yet another|consecutive|in a row|back-to-back|streak)\b/i;

/**
 * "the fourth over", "5th over": `over` is over.ball with overs counted from 0, so
 * "4.2" is in the 5th over. A model easily gets this wrong, so lines never count overs.
 */
const OVER_COUNT = /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|final|\d+(st|nd|rd|th))\s+over\b/i;

export type GuardResult = { ok: true; line: string } | { ok: false; reason: string };

/** Every number the facts contain; nothing else may appear in a line. */
function numbersIn(facts: BallFacts): Set<number> {
  return new Set((JSON.stringify(facts).match(/\d+/g) ?? []).map(Number));
}

/** Each part of each roster name ("Arin", "Vale", "Arin Vale"), to spot people not in this ball. */
function nameParts(names: readonly string[]): Set<string> {
  const parts = new Set<string>();
  for (const name of names) for (const part of name.split(/\s+/)) if (part) parts.add(part);
  return parts;
}

/**
 * Checks one AI commentary line against the ball's facts. A line passes only if
 * every number in it (as digits or words) is in the facts, it names nobody from the
 * roster except the players in this ball, it claims no stat or history, and it is one
 * short line. Anything else is rejected and the caller uses the template line.
 */
export function checkLine(raw: string, facts: BallFacts, roster: readonly string[]): GuardResult {
  const line = raw.trim().replace(/^["'“”]+|["'“”]+$/g, "").trim();
  if (line === "") return { ok: false, reason: "empty" };
  if (/[\r\n]/.test(line)) return { ok: false, reason: "more than one line" };
  if (line.length > MAX_LINE_LENGTH) return { ok: false, reason: "too long" };
  if (/[<>*_`#[\]]|https?:/i.test(line)) return { ok: false, reason: "markup or link" };

  const overCount = line.match(OVER_COUNT);
  if (overCount) return { ok: false, reason: `counts overs: ${overCount[0]}` };

  const allowed = numbersIn(facts);
  for (const token of line.match(/\d+(?:\.\d+)?/g) ?? []) {
    if (token.includes(".") ? token !== facts.over : !allowed.has(Number(token))) {
      return { ok: false, reason: `number not in facts: ${token}` };
    }
  }
  for (const word of line.toLowerCase().match(/[a-z]+/g) ?? []) {
    const value = NUMBER_WORDS[word];
    if (value !== undefined && !allowed.has(value)) return { ok: false, reason: `number not in facts: ${word}` };
  }

  const stat = line.match(STAT_CLAIMS);
  if (stat) return { ok: false, reason: `stat claim: ${stat[0]}` };

  const inBall = nameParts(peopleIn(facts));
  for (const part of nameParts(roster)) {
    if (!inBall.has(part) && new RegExp(`\\b${part}\\b`).test(line)) {
      return { ok: false, reason: `player not in this ball: ${part}` };
    }
  }

  return { ok: true, line };
}
