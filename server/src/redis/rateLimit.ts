import { randomUUID } from "node:crypto";
import type { RateDecision, RateLimiter } from "../chat/rateLimit.js";
import { throttledWarn, type RedisLink } from "./connection.js";

/**
 * The same sliding window as MemoryRateLimiter, kept in a Redis sorted set so the
 * limit holds however many servers a fan's requests land on. One script call per hit,
 * so two servers can't both let the 6th message through.
 */
const SLIDING_WINDOW = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
if redis.call('ZCARD', key) >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  return {0, tonumber(oldest[2]) + window - now}
end
redis.call('ZADD', key, now, ARGV[4])
redis.call('PEXPIRE', key, window)
return {1, 0}
`;

export class RedisRateLimiter implements RateLimiter {
  private readonly warn = throttledWarn();

  constructor(
    private readonly link: RedisLink,
    /** Which limit this is ("chat", "ask"), part of the key. */
    private readonly name: string,
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  async hit(key: string): Promise<RateDecision> {
    try {
      const reply = (await this.link.client.eval(SLIDING_WINDOW, {
        keys: [`${this.link.prefix}:limit:${this.name}:${key}`],
        arguments: [String(this.now()), String(this.windowMs), String(this.limit), randomUUID()],
      })) as [number, number];
      return { allowed: reply[0] === 1, retryAfterMs: Math.max(0, Number(reply[1])) };
    } catch (err) {
      // Redis down: let the request through rather than refuse every fan.
      this.warn("limit", `Redis rate limit (${this.name}) unavailable, allowing: ${(err as Error).message}`);
      return { allowed: true, retryAfterMs: 0 };
    }
  }
}
