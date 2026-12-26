import { EventEmitter } from "node:events";
import { throttledWarn, type RedisLink } from "./connection.js";

interface Envelope<T> {
  from: string;
  message: T;
}

/**
 * A bus shared by every server through Redis pub/sub, with the same publish/subscribe
 * shape as the in-memory buses. One channel per kind (balls, chat, ...), all matches.
 *
 * A message goes to this server's own subscribers at once, then to Redis for the
 * others; each server skips its own copy coming back. So a slow or broken Redis never
 * delays fans on the server that made the message.
 */
export class RedisRelay<T> {
  private readonly local = new EventEmitter().setMaxListeners(0);
  private readonly channel: string;
  private readonly warn = throttledWarn();
  private ready: Promise<void>;

  constructor(
    private readonly link: RedisLink,
    kind: string,
    private readonly matchOf: (message: T) => string,
  ) {
    this.channel = `${link.prefix}:${kind}`;
    this.ready = link.subscriber.subscribe(this.channel, (raw) => this.receive(raw));
  }

  /** Resolves once this server is listening on Redis. */
  listening(): Promise<void> {
    return this.ready;
  }

  publish(message: T): void {
    this.local.emit(this.matchOf(message), message);
    const envelope: Envelope<T> = { from: this.link.instanceId, message };
    this.link.client.publish(this.channel, JSON.stringify(envelope)).catch((err: Error) => {
      // Balls are safe: other servers fill seq gaps from Postgres on the next ball.
      this.warn("publish", `Redis publish on ${this.channel} failed: ${err.message}`);
    });
  }

  subscribe(matchId: string, listener: (message: T) => void): () => void {
    this.local.on(matchId, listener);
    return () => this.local.off(matchId, listener);
  }

  private receive(raw: string) {
    let envelope: Envelope<T>;
    try {
      envelope = JSON.parse(raw) as Envelope<T>;
    } catch {
      return;
    }
    if (envelope.from === this.link.instanceId) return;
    this.local.emit(this.matchOf(envelope.message), envelope.message);
  }
}
