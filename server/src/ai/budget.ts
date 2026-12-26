const MINUTE_MS = 60_000;
/** Without a retry time from Google, a 429 pauses the AI this long. */
const DEFAULT_QUOTA_PAUSE_MS = 60_000;
/** A 503 ("high demand") pauses the AI briefly. */
const OVERLOAD_PAUSE_MS = 10_000;

/**
 * How long to stop calling the AI after an error: a 429 until Google's retry time
 * (Retry-After header, or "retry in 58s" in the message), a 503 briefly. null: no pause.
 */
export function pauseAfter(err: unknown): number | null {
  const e = err as { status?: unknown; headers?: { get?: (name: string) => string | null }; message?: unknown };
  if (e?.status === 503) return OVERLOAD_PAUSE_MS;
  if (e?.status !== 429) return null;
  const header = Number(e.headers?.get?.("retry-after"));
  if (Number.isFinite(header) && header > 0) return header * 1000;
  const inMessage = /retry in (\d+(?:\.\d+)?)\s*s/i.exec(String(e.message ?? ""));
  return inMessage ? Math.ceil(Number(inMessage[1]) * 1000) : DEFAULT_QUOTA_PAUSE_MS;
}

/**
 * AI calls per minute for one feature, plus a pause after quota or overload errors.
 * Gemini's quota is per key and shared by moderation, commentary and Ask, so each
 * feature takes only its own part of it.
 */
export class AiBudget {
  private calls: number[] = [];
  private pausedUntil = -Infinity;

  constructor(
    readonly perMinute: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Counts one call if fewer than `limit` (default: the whole budget) were made in the last minute. */
  take(limit = this.perMinute): boolean {
    const now = this.now();
    if (now < this.pausedUntil) return false;
    this.calls = this.calls.filter((t) => now - t < MINUTE_MS);
    if (this.calls.length >= limit) return false;
    this.calls.push(now);
    return true;
  }

  /** Records a failed call; returns the pause it caused in ms, or null. */
  failed(err: unknown): number | null {
    const pause = pauseAfter(err);
    if (pause !== null) this.pausedUntil = Math.max(this.pausedUntil, this.now() + pause);
    return pause;
  }
}
