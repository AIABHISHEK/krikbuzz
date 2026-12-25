export interface RateDecision {
  allowed: boolean;
  /** When refused: how long until the oldest attempt leaves the window. */
  retryAfterMs: number;
}

/** Counts attempts per key. Build 16 adds a Redis version so the limit holds across servers. */
export interface RateLimiter {
  hit(key: string): Promise<RateDecision>;
}

/**
 * Sliding window: at most `limit` attempts in any `windowMs`. Refused attempts are not
 * counted, so a fan who waits `retryAfterMs` can always send again.
 */
export class MemoryRateLimiter implements RateLimiter {
  private readonly hits = new Map<string, number[]>();
  private calls = 0;

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  async hit(key: string): Promise<RateDecision> {
    const now = this.now();
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (++this.calls % 1000 === 0) this.sweep(now);

    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return { allowed: false, retryAfterMs: recent[0]! + this.windowMs - now };
    }
    recent.push(now);
    this.hits.set(key, recent);
    return { allowed: true, retryAfterMs: 0 };
  }

  /** Forgets keys with no recent attempts, so memory stays bounded. */
  private sweep(now: number) {
    for (const [key, times] of this.hits) {
      if (times.every((t) => now - t >= this.windowMs)) this.hits.delete(key);
    }
  }
}
