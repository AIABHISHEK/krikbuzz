import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { createClient } from "redis";

// Keep retrying with a capped wait: the app keeps serving its own fans meanwhile.
const newClient = (url: string) =>
  createClient({ url, socket: { reconnectStrategy: (retries) => Math.min(retries * 200, 5000) } });
export type RedisClient = ReturnType<typeof newClient>;

/** Two connections: one for commands and publishing, one held by subscriptions (Redis requires that). */
export interface RedisLink {
  client: RedisClient;
  subscriber: RedisClient;
  /** Channel and key prefix, e.g. "krikbuzz". */
  prefix: string;
  /** This server, so it can skip its own messages coming back from Redis. */
  instanceId: string;
  close(): Promise<void>;
}

/** Warns at most once a minute per topic, so a Redis outage does not flood the log. */
export function throttledWarn(intervalMs = 60_000) {
  const last = new Map<string, number>();
  return (topic: string, message: string) => {
    const now = Date.now();
    if (now - (last.get(topic) ?? -Infinity) < intervalMs) return;
    last.set(topic, now);
    console.warn(message);
  };
}

export async function connectRedis(url: string, prefix: string): Promise<RedisLink> {
  const warn = throttledWarn();
  const client = newClient(url);
  client.on("error", (err: Error) => warn("redis", `Redis: ${err.message} (reconnecting)`));
  const subscriber = client.duplicate();
  subscriber.on("error", (err: Error) => warn("redis-sub", `Redis subscriber: ${err.message} (reconnecting)`));
  await Promise.all([client.connect(), subscriber.connect()]);
  return {
    client,
    subscriber,
    prefix,
    instanceId: `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`,
    close: async () => {
      await Promise.allSettled([subscriber.close(), client.close()]);
    },
  };
}
