import { numbersIn, unknownNumber, unknownPerson, withShots } from "../ai/grounding.js";
import { peopleInFacts, type MatchFacts } from "./facts.js";

export const MAX_ANSWER_LENGTH = 300;

export type AnswerCheck = { ok: true; answer: string } | { ok: false; reason: string };

/**
 * Checks an AI answer against the facts it was given: every number (digits or words)
 * must be in the facts, it may name only players in the facts, and it must be short
 * plain text. A failed answer is never shown; the fan gets a refusal instead.
 */
export function checkAnswer(raw: string, facts: MatchFacts, roster: readonly string[]): AnswerCheck {
  const answer = raw.trim().replace(/\s+/g, " ");
  if (answer === "") return { ok: false, reason: "empty" };
  if (answer.length > MAX_ANSWER_LENGTH) return { ok: false, reason: "too long" };
  if (/[<>*_`#[\]]|https?:/i.test(answer)) return { ok: false, reason: "markup or link" };

  const number = unknownNumber(answer, withShots(numbersIn(facts), facts.totals));
  if (number !== null) return { ok: false, reason: `number not in facts: ${number}` };

  const person = unknownPerson(answer, roster, peopleInFacts(facts));
  if (person !== null) return { ok: false, reason: `player not in facts: ${person}` };

  return { ok: true, answer };
}
