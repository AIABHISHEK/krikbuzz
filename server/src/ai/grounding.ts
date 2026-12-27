/**
 * Checks shared by every AI feature: an AI text may only contain numbers and people
 * that are in the facts it was given. Anything else is treated as invented.
 */

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, nought: 0, nil: 0,
  one: 1, single: 1, two: 2, couple: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90, hundred: 100,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  once: 1, twice: 2, thrice: 3,
};

/** Every number in the facts: whole numbers (also the parts of decimals) and decimals as written. */
export function numbersIn(facts: unknown): { ints: Set<number>; decimals: Set<string> } {
  const json = JSON.stringify(facts);
  return {
    ints: new Set((json.match(/\d+/g) ?? []).map(Number)),
    decimals: new Set(json.match(/\d+\.\d+/g) ?? []),
  };
}

/**
 * "A six" and "1 four" are shots, and read as the numbers 6 and 4. When the facts count
 * at least one six (or four), those numbers are grounded too.
 */
export function withShots(
  allowed: { ints: Set<number>; decimals: Set<string> },
  shots: { fours: number; sixes: number },
): { ints: Set<number>; decimals: Set<string> } {
  const ints = new Set(allowed.ints);
  if (shots.fours > 0) ints.add(4);
  if (shots.sixes > 0) ints.add(6);
  return { ints, decimals: allowed.decimals };
}

/** The first number in `text` (digits or words) that the facts do not contain, or null. */
export function unknownNumber(text: string, allowed: { ints: Set<number>; decimals: Set<string> }): string | null {
  for (const token of text.match(/\d+(?:\.\d+)?/g) ?? []) {
    if (token.includes(".") ? !allowed.decimals.has(token) : !allowed.ints.has(Number(token))) return token;
  }
  for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    const value = NUMBER_WORDS[word];
    if (value !== undefined && !allowed.ints.has(value)) return word;
  }
  return null;
}

/** Each part of each name ("Arin", "Vale"). */
function nameParts(names: readonly string[]): Set<string> {
  const parts = new Set<string>();
  for (const name of names) for (const part of name.split(/\s+/)) if (part) parts.add(part);
  return parts;
}

/**
 * The first part of a roster name that appears in `text` but belongs to nobody in
 * `allowed`, or null. Case-sensitive whole words, so "Stone" the name, not "stone".
 */
export function unknownPerson(text: string, roster: readonly string[], allowed: readonly string[]): string | null {
  const ok = nameParts(allowed);
  for (const part of nameParts(roster)) {
    if (!ok.has(part) && new RegExp(`\\b${part}\\b`).test(text)) return part;
  }
  return null;
}
