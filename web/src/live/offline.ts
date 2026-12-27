import { oversText, type Scorecard } from "@scoring";
import type { BallMessage, Match } from "../api/types";

/**
 * What the app keeps for offline use, in localStorage: the last game shown for each match
 * and the last match list. Saved by the app as data arrives, so it is as new as the last
 * ball this browser saw (a cache of the REST calls would stop at the page load).
 */
export interface SavedMatch {
  match: Match;
  gameNo: number;
  balls: BallMessage[];
  savedAt: string;
}
export interface SavedMatchList {
  matches: Match[];
  savedAt: string;
}

const MATCH_KEY = (matchId: string) => `krikbuzz.saved.match.${matchId}`;
const LIST_KEY = "krikbuzz.saved.matches";

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the app still works online, just not offline.
  }
}

function read(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

export function saveMatch(saved: Omit<SavedMatch, "savedAt">, now = new Date()) {
  write(MATCH_KEY(saved.match.id), { ...saved, savedAt: now.toISOString() });
}

export function loadSavedMatch(matchId: string): SavedMatch | null {
  const value = read(MATCH_KEY(matchId)) as Partial<SavedMatch> | null;
  if (!value || value.match?.id !== matchId || typeof value.gameNo !== "number" || !Array.isArray(value.balls)) return null;
  if (typeof value.savedAt !== "string") return null;
  return value as SavedMatch;
}

export function saveMatchList(matches: Match[], now = new Date()) {
  write(LIST_KEY, { matches, savedAt: now.toISOString() });
}

export function loadSavedMatchList(): SavedMatchList | null {
  const value = read(LIST_KEY) as Partial<SavedMatchList> | null;
  if (!value || !Array.isArray(value.matches) || typeof value.savedAt !== "string") return null;
  return value as SavedMatchList;
}

/** "You're offline. Showing the scorecard saved after 3.4 overs of the chase." */
export function offlineLine(scorecard: Scorecard): string {
  const current = scorecard.innings.at(-1);
  if (scorecard.result) return "You're offline. Showing the result saved when this game ended.";
  if (!current) return "You're offline. Showing the match saved before the first ball.";
  const chase = current.innings === 2 ? " of the chase" : "";
  return `You're offline. Showing the scorecard saved after ${oversText(current.overs)}${chase}.`;
}
