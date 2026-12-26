import { numbersIn, unknownNumber, unknownPerson } from "../ai/grounding.js";
import { peopleIn, type BallFacts } from "./facts.js";

export const MAX_LINE_LENGTH = 160;

/** Words that claim a stat or history one ball cannot show. */
const STAT_CLAIMS =
  /\b(hat-?trick|century|centuries|half-century|milestone|record|career|average|economy|strike rate|maiden|duck|personal best|best ever|so far|previous|earlier|again|another|yet another|consecutive|in a row|back-to-back|streak)\b/i;

/**
 * "the fourth over", "5th over": `over` is over.ball with overs counted from 0, so
 * "4.2" is in the 5th over. A model easily gets this wrong, so lines never count overs.
 */
const OVER_COUNT = /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|final|\d+(st|nd|rd|th))\s+over\b/i;

export type GuardResult = { ok: true; line: string } | { ok: false; reason: string };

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

  const number = unknownNumber(line, numbersIn(facts));
  if (number !== null) return { ok: false, reason: `number not in facts: ${number}` };

  const stat = line.match(STAT_CLAIMS);
  if (stat) return { ok: false, reason: `stat claim: ${stat[0]}` };

  const person = unknownPerson(line, roster, peopleIn(facts));
  if (person !== null) return { ok: false, reason: `player not in this ball: ${person}` };

  return { ok: true, line };
}
