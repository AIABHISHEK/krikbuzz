import type { BallMessage } from "../balls/repo.js";
import type { ChatMessage } from "../chat/repo.js";
import { MemoryRateLimiter, type RateLimiter } from "../chat/rateLimit.js";
import type { CommentaryMessage } from "../commentary/repo.js";
import { config } from "../config.js";
import type { RedisLink } from "../redis/connection.js";
import { RedisRateLimiter } from "../redis/rateLimit.js";
import { RedisRelay } from "../redis/relay.js";
import type { SimulatorNotice } from "../simulator/control.js";
import type { SummaryMessage } from "../summary/repo.js";
import { InMemoryBallBus, type BallBus } from "./bus.js";
import { InMemoryChatBus, type ChatBus } from "./chatBus.js";
import { InMemoryCommentaryBus, type CommentaryBus } from "./commentaryBus.js";
import { InMemorySimulatorBus, type SimulatorBus } from "./simulatorBus.js";
import { InMemorySummaryBus, type SummaryBus } from "./summaryBus.js";

/** How messages and limits are shared: in this process, or across servers through Redis. */
export interface Transport {
  bus: BallBus;
  chatBus: ChatBus;
  commentaryBus: CommentaryBus;
  simulatorBus: SimulatorBus;
  summaryBus: SummaryBus;
  chatLimiter: RateLimiter;
  askLimiter: RateLimiter;
  /** Null for a single server. */
  link: RedisLink | null;
  /** Resolves once every Redis subscription is listening. */
  ready: Promise<void>;
}

export function memoryTransport(): Transport {
  return {
    bus: new InMemoryBallBus(),
    chatBus: new InMemoryChatBus(),
    commentaryBus: new InMemoryCommentaryBus(),
    simulatorBus: new InMemorySimulatorBus(),
    summaryBus: new InMemorySummaryBus(),
    chatLimiter: new MemoryRateLimiter(config.chat.rateLimit, config.chat.rateWindowMs),
    askLimiter: new MemoryRateLimiter(config.ask.rateLimit, config.ask.rateWindowMs),
    link: null,
    ready: Promise.resolve(),
  };
}

interface Limit {
  rateLimit: number;
  rateWindowMs: number;
}

export function redisTransport(link: RedisLink, limits: { chat: Limit; ask: Limit } = config): Transport {
  const balls = new RedisRelay<BallMessage>(link, "balls", (b) => b.match_id);
  const chat = new RedisRelay<ChatMessage>(link, "chat", (m) => m.matchId);
  const commentary = new RedisRelay<CommentaryMessage>(link, "commentary", (m) => m.matchId);
  const simulator = new RedisRelay<SimulatorNotice>(link, "simulator", (n) => n.matchId);
  const summary = new RedisRelay<SummaryMessage>(link, "summary", (m) => m.matchId);
  return {
    bus: balls,
    chatBus: chat,
    commentaryBus: commentary,
    simulatorBus: simulator,
    summaryBus: summary,
    chatLimiter: new RedisRateLimiter(link, "chat", limits.chat.rateLimit, limits.chat.rateWindowMs),
    askLimiter: new RedisRateLimiter(link, "ask", limits.ask.rateLimit, limits.ask.rateWindowMs),
    link,
    ready: Promise.all([balls, chat, commentary, simulator, summary].map((r) => r.listening())).then(() => {}),
  };
}
