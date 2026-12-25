import { describe, expect, it } from "vitest";
import { MemoryRateLimiter } from "../../src/chat/rateLimit.js";

describe("MemoryRateLimiter (5 per 10 s)", () => {
  function limiter() {
    let now = 0;
    const l = new MemoryRateLimiter(5, 10_000, () => now);
    return { l, at: (t: number) => (now = t) };
  }

  it("allows 5, refuses the 6th, and says when to retry", async () => {
    const { l, at } = limiter();
    for (const t of [0, 1000, 2000, 3000, 4000]) {
      at(t);
      expect((await l.hit("fan")).allowed).toBe(true);
    }
    at(4500);
    expect(await l.hit("fan")).toEqual({ allowed: false, retryAfterMs: 5500 });
  });

  it("slides: the oldest attempt leaving the window frees one slot", async () => {
    const { l, at } = limiter();
    for (const t of [0, 1000, 2000, 3000, 4000]) {
      at(t);
      await l.hit("fan");
    }
    at(9999);
    expect((await l.hit("fan")).allowed).toBe(false);
    at(10_000);
    expect((await l.hit("fan")).allowed).toBe(true); // the attempt at 0 has left
    expect((await l.hit("fan")).allowed).toBe(false); // the one at 1000 has not
  });

  it("does not count refused attempts, and keeps fans apart", async () => {
    const { l, at } = limiter();
    for (let i = 0; i < 5; i++) await l.hit("a");
    at(5000);
    for (let i = 0; i < 20; i++) expect((await l.hit("a")).allowed).toBe(false);
    expect((await l.hit("b")).allowed).toBe(true);
    at(10_000);
    expect((await l.hit("a")).allowed).toBe(true);
  });
});
