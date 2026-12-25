import { leaderboardOf, type BoardRow } from "./repo.js";

export const LEADERBOARD_TTL_MS = 2000;

interface Entry {
  at: number;
  rows: Promise<BoardRow[]>;
}

/**
 * Reads a game's leaderboard at most once per TTL per server, however many fans ask.
 * Requests that arrive while a read is running share it. Time-based, so it stays
 * correct with several server instances and needs no invalidation messages.
 */
export class LeaderboardCache {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly ttlMs = LEADERBOARD_TTL_MS,
    private readonly load: typeof leaderboardOf = leaderboardOf,
    private readonly now: () => number = Date.now,
  ) {}

  get(matchId: string, gameNo: number): Promise<BoardRow[]> {
    const key = `${matchId}:${gameNo}`;
    const hit = this.entries.get(key);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.rows;

    const rows = this.load(matchId, gameNo);
    const entry = { at: this.now(), rows };
    this.entries.set(key, entry);
    // A failed read is not cached.
    rows.catch(() => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
    });
    // Only a few games are ever asked for; drop the rest so the map stays small.
    if (this.entries.size > 32) this.entries.delete(this.entries.keys().next().value!);
    return rows;
  }
}
