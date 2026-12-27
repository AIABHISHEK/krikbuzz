import { numbersIn, unknownNumber, unknownPerson, withShots } from "../ai/grounding.js";
import { peopleInSummary, type SummaryFacts } from "./facts.js";

export const MAX_SUMMARY_LENGTH = 200;
export const MAX_HIGHLIGHT_LENGTH = 140;

export type SummaryCheck =
  | { ok: true; summary: string; highlights: [string, string, string] }
  | { ok: false; reason: string };

const clean = (s: string) => s.trim().replace(/\s+/g, " ");

/**
 * Checks an AI innings summary against the innings it describes: exactly 3 different
 * highlights, short plain text, every number in the facts, only players of the innings.
 * A summary that fails is never shown; the template is used instead.
 */
export function checkSummary(
  raw: { summary: string; highlights: readonly string[] },
  facts: SummaryFacts,
  roster: readonly string[],
): SummaryCheck {
  const summary = clean(raw.summary);
  const highlights = raw.highlights.map(clean);
  if (highlights.length !== 3) return { ok: false, reason: `${highlights.length} highlights` };
  if (new Set(highlights.map((h) => h.toLowerCase())).size !== 3) return { ok: false, reason: "repeated highlight" };
  if (summary === "" || highlights.some((h) => h === "")) return { ok: false, reason: "empty" };
  if (summary.length > MAX_SUMMARY_LENGTH) return { ok: false, reason: "summary too long" };
  if (highlights.some((h) => h.length > MAX_HIGHLIGHT_LENGTH)) return { ok: false, reason: "highlight too long" };

  const allowed = withShots(numbersIn(facts), facts.facts);
  const people = peopleInSummary(facts);
  for (const text of [summary, ...highlights]) {
    if (/[<>*_`#[\]]|https?:/i.test(text)) return { ok: false, reason: "markup or link" };
    const number = unknownNumber(text, allowed);
    if (number !== null) return { ok: false, reason: `number not in facts: ${number}` };
    const person = unknownPerson(text, roster, people);
    if (person !== null) return { ok: false, reason: `player not in this innings: ${person}` };
  }
  return { ok: true, summary, highlights: highlights as [string, string, string] };
}
