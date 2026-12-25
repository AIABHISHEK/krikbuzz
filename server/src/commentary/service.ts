import type { Ball } from "../scoring/index.js";
import { factsFor, type BallFacts, type ScoreAfter } from "./facts.js";
import { checkLine } from "./guard.js";
import { insertCommentary, type CommentaryMessage, type CommentarySource } from "./repo.js";
import { templateLine } from "./templates.js";
import type { CommentaryWriter } from "./writer.js";

export interface CommentaryOptions {
  /** null: templates only (no key, or COMMENTARY_AI=off). */
  writer: CommentaryWriter | null;
  /** Every player of the match, so the guard can spot a name that is not in the ball. */
  roster: readonly string[];
  publish: (message: CommentaryMessage) => void;
  /** AI calls running at once; a ball that finds them all busy gets its template line at once. */
  maxInFlight?: number;
  /**
   * AI calls per minute. The key's quota is shared with chat moderation, so commentary
   * takes only part of it. Big balls may use all of it, other balls only half.
   */
  aiPerMinute?: number;
  store?: typeof insertCommentary;
  log?: (message: string) => void;
  now?: () => number;
}

const LOG_EVERY_MS = 60_000;
const MINUTE_MS = 60_000;
/** Without a retry time from Google, a 429 pauses the AI this long. */
const DEFAULT_QUOTA_PAUSE_MS = 60_000;
/** A 503 ("high demand") pauses the AI briefly. */
const OVERLOAD_PAUSE_MS = 10_000;

/** Wickets, boundaries and extras: the balls worth an AI line when calls are scarce. */
export function isBigBall(facts: BallFacts): boolean {
  return facts.wicket !== null || facts.extras !== null || facts.runs_off_bat === 4 || facts.runs_off_bat === 6;
}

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
 * Writes one line of commentary per ball, after the ball has gone out. `handle` never
 * waits: the ball is already stored and broadcast, and its commentary follows when
 * ready. The AI line is used only if it passes the guard; otherwise, or if the AI is
 * off, slow or failing, the ball gets a template line. Either way every ball gets one.
 */
export class CommentaryService {
  private inFlight = 0;
  private readonly jobs = new Set<Promise<void>>();
  private readonly maxInFlight: number;
  private readonly store: typeof insertCommentary;
  private readonly log: (message: string) => void;
  private readonly now: () => number;
  private lastWarnAt = -Infinity;
  private quietFallbacks = 0;
  private readonly aiPerMinute: number;
  /** Start times of AI calls in the last minute. */
  private calls: number[] = [];
  private pausedUntil = -Infinity;

  constructor(private readonly opts: CommentaryOptions) {
    this.maxInFlight = opts.maxInFlight ?? 2;
    this.aiPerMinute = opts.aiPerMinute ?? 8;
    this.store = opts.store ?? insertCommentary;
    this.log = opts.log ?? ((m) => console.warn(m));
    this.now = opts.now ?? Date.now;
  }

  /** Call after the ball is committed and broadcast. Returns at once. */
  handle(ball: Ball & { match_id: string }, score: ScoreAfter): void {
    const facts = factsFor(ball, score);
    const job = this.lineFor(ball.seq, facts)
      .then(async ({ text, source }) => {
        const message = await this.store(ball.match_id, ball.seq, text, source);
        if (message) this.opts.publish(message);
      })
      .catch((err: unknown) => this.log(`Commentary for ball ${ball.seq} not saved: ${(err as Error).message}`))
      .finally(() => this.jobs.delete(job));
    this.jobs.add(job);
  }

  /** Resolves when every started line is saved (for shutdown and tests). */
  async idle(): Promise<void> {
    while (this.jobs.size > 0) await Promise.all([...this.jobs]);
  }

  private async lineFor(seq: number, facts: BallFacts): Promise<{ text: string; source: CommentarySource }> {
    const template = { text: templateLine(facts, seq), source: "template" as const };
    const { writer, roster } = this.opts;
    if (!writer || this.inFlight >= this.maxInFlight || !this.takeCall(isBigBall(facts))) return template;

    this.inFlight += 1;
    try {
      const checked = checkLine(await writer.write(facts), facts, roster);
      if (checked.ok) return { text: checked.line, source: "ai" };
      this.warn(`AI line rejected (${checked.reason})`);
    } catch (err) {
      const pause = pauseAfter(err);
      if (pause !== null) this.pausedUntil = Math.max(this.pausedUntil, this.now() + pause);
      this.warn(`AI unavailable (${(err as Error).message})${pause !== null ? `, paused for ${Math.round(pause / 1000)} s` : ""}`);
    } finally {
      this.inFlight -= 1;
    }
    return template;
  }

  /** Counts one AI call against the minute's budget, if the ball may have one now. */
  private takeCall(big: boolean): boolean {
    const now = this.now();
    if (now < this.pausedUntil) return false;
    this.calls = this.calls.filter((t) => now - t < MINUTE_MS);
    const limit = big ? this.aiPerMinute : Math.floor(this.aiPerMinute / 2);
    if (this.calls.length >= limit) return false;
    this.calls.push(now);
    return true;
  }

  /** At most one warning a minute: a quota or outage would otherwise log every ball. */
  private warn(reason: string) {
    const now = this.now();
    if (now - this.lastWarnAt < LOG_EVERY_MS) {
      this.quietFallbacks += 1;
      return;
    }
    const more = this.quietFallbacks > 0 ? `; ${this.quietFallbacks} more since the last warning` : "";
    this.log(`Commentary: ${reason}, template line used${more}`);
    this.lastWarnAt = now;
    this.quietFallbacks = 0;
  }
}
