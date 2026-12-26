import { EventEmitter } from "node:events";
import type { BallMessage } from "../balls/repo.js";

export type BallListener = (ball: BallMessage) => void;

/**
 * Carries committed balls from the simulator to the WebSocket hub. Publishers only
 * publish balls that are already in the database, so a subscriber that misses one can
 * always fetch it from there.
 */
export interface BallBus {
  publish(ball: BallMessage): void;
  /** Returns a function that unsubscribes. */
  subscribe(matchId: string, listener: BallListener): () => void;
}

/** Single-process bus. With Redis, `RedisRelay` takes its place so every server gets every ball. */
export class InMemoryBallBus implements BallBus {
  private readonly emitter = new EventEmitter().setMaxListeners(0);

  publish(ball: BallMessage): void {
    this.emitter.emit(ball.match_id, ball);
  }

  subscribe(matchId: string, listener: BallListener): () => void {
    this.emitter.on(matchId, listener);
    return () => this.emitter.off(matchId, listener);
  }
}
