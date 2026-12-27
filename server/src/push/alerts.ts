import { sendNotification, type RequestOptions } from "web-push";
import type { BallRow } from "../balls/repo.js";
import type { ScoreAfter } from "../commentary/facts.js";
import { dismissalText, oversFromBalls, oversText } from "../scoring/index.js";
import { allowedEndpoint } from "./endpoint.js";
import { deleteSubscriptionById, subscriptionsOf, type PushSubscriptionRow } from "./repo.js";

export interface WicketAlert {
  title: string;
  body: string;
  /** Opened when the fan taps the notification. */
  url: string;
  /** A newer alert for the match replaces an unread one on the device. */
  tag: string;
}

/** "Wicket: Dev Marlow" / "Leg before wicket, Kiran Holt. Coastal Cyclones 28/4 after 4.3 overs." */
export function wicketAlert(ball: BallRow, score: ScoreAfter): WicketAlert | null {
  if (!ball.wicket_kind) return null;
  const out = ball.wicket_player ?? ball.batter;
  const overs = oversText(oversFromBalls(score.legalBalls));
  return {
    title: `Wicket: ${out}`,
    body: `${dismissalText(ball.wicket_kind, ball.bowler)}. ${ball.batting_team} ${score.runs}/${score.wickets} after ${overs}.`,
    url: `/match/${encodeURIComponent(ball.match_id)}`,
    tag: `wicket-${ball.match_id}`,
  };
}

/** Web Push topic: at most 32 URL-safe characters. */
export const topicFor = (matchId: string) => `wicket-${matchId}`.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);

export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
/** Sends one message; throws with `statusCode` when the push service refuses it. */
export type PushTransport = (target: PushTarget, payload: string, topic: string) => Promise<unknown>;

export interface VapidSettings {
  publicKey: string;
  privateKey: string;
  subject: string;
  ttlSeconds: number;
}

/** The options for web-push: VAPID details, a TTL, high urgency and the match's topic. */
export function pushOptions(vapid: VapidSettings, topic: string): RequestOptions {
  return {
    vapidDetails: { subject: vapid.subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey },
    TTL: vapid.ttlSeconds,
    urgency: "high",
    topic,
    timeout: 10_000,
  };
}

export function webPushTransport(vapid: VapidSettings): PushTransport {
  return (target, payload, topic) => sendNotification(target, payload, pushOptions(vapid, topic));
}

export interface WicketAlertsOptions {
  send: PushTransport;
  allowedHosts: readonly string[];
  /** Sends at once; the rest wait. */
  concurrency?: number;
  list?: (matchId: string) => Promise<PushSubscriptionRow[]>;
  remove?: (id: string) => Promise<void>;
  log?: (message: string) => void;
}

/**
 * Wicket alerts to every fan who turned them on for the match. Runs after the ball has
 * gone out (`handle` returns at once), so a slow push service never holds up the feed.
 * Not retried: a late wicket alert is worse than none.
 */
export class WicketAlerts {
  private readonly jobs = new Set<Promise<void>>();
  private readonly list: NonNullable<WicketAlertsOptions["list"]>;
  private readonly remove: NonNullable<WicketAlertsOptions["remove"]>;
  private readonly log: (message: string) => void;

  constructor(private readonly opts: WicketAlertsOptions) {
    this.list = opts.list ?? ((matchId) => subscriptionsOf(matchId));
    this.remove = opts.remove ?? ((id) => deleteSubscriptionById(id));
    this.log = opts.log ?? ((m) => console.log(m));
  }

  handle(ball: BallRow, score: ScoreAfter): void {
    const alert = wicketAlert(ball, score);
    if (!alert) return;
    const job = this.sendAll(ball.match_id, alert)
      .catch((err: unknown) => this.log(`Wicket alerts for ${ball.match_id} not sent: ${(err as Error).message}`))
      .finally(() => this.jobs.delete(job));
    this.jobs.add(job);
  }

  /** Resolves when every started alert is sent (for shutdown and tests). */
  async idle(): Promise<void> {
    while (this.jobs.size > 0) await Promise.all([...this.jobs]);
  }

  private async sendAll(matchId: string, alert: WicketAlert): Promise<void> {
    const subs = (await this.list(matchId)).filter((s) => allowedEndpoint(s.endpoint, this.opts.allowedHosts));
    const payload = JSON.stringify(alert);
    const topic = topicFor(matchId);
    let next = 0;
    let failed = 0;
    let removed = 0;
    let lastError = "";
    const worker = async () => {
      while (next < subs.length) {
        const sub = subs[next++]!;
        try {
          await this.opts.send({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, topic);
        } catch (err) {
          const status = (err as { statusCode?: unknown }).statusCode;
          if (status === 404 || status === 410) {
            // The browser dropped this subscription: stop sending to it.
            removed += 1;
            await this.remove(sub.id).catch(() => {});
          } else {
            failed += 1;
            lastError = status ? `HTTP ${String(status)}` : (err as Error).message;
          }
        }
      }
    };
    const workers = Math.max(1, Math.min(this.opts.concurrency ?? 10, subs.length));
    await Promise.all(Array.from({ length: workers }, worker));
    // One line per wicket, never one per fan.
    if (subs.length === 0) return;
    const sent = subs.length - failed - removed;
    let line = `Wicket alert for ${matchId}: sent ${sent} of ${subs.length}`;
    if (removed > 0) line += `, removed ${removed} expired`;
    if (failed > 0) line += `, ${failed} failed (last: ${lastError})`;
    this.log(line);
  }
}
