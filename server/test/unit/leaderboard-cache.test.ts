import { describe, expect, it, vi } from "vitest";
import { LeaderboardCache } from "../../src/predictions/leaderboard.js";
import type { BoardRow } from "../../src/predictions/repo.js";

const row = (points: number): BoardRow => ({ userId: "u", name: "A", rank: 1, points, predictions: 1 });

describe("LeaderboardCache", () => {
  it("reads once per TTL and shares a read in flight", async () => {
    let now = 0;
    const load = vi.fn(async () => [row(load.mock.calls.length)]);
    const cache = new LeaderboardCache(2000, load, () => now);

    const [a, b] = await Promise.all([cache.get("m", 1), cache.get("m", 1)]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);

    now = 1999;
    await cache.get("m", 1);
    expect(load).toHaveBeenCalledTimes(1);
    now = 2000;
    expect((await cache.get("m", 1))[0]!.points).toBe(2);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("keeps games apart and does not cache a failed read", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("db down")).mockResolvedValue([row(5)]);
    const cache = new LeaderboardCache(2000, load, () => 0);
    await expect(cache.get("m", 1)).rejects.toThrow("db down");
    expect((await cache.get("m", 1))[0]!.points).toBe(5);
    await cache.get("m", 2);
    expect(load).toHaveBeenCalledTimes(3);
  });
});
