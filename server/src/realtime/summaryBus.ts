import { EventEmitter } from "node:events";
import type { SummaryMessage } from "../summary/repo.js";

export type SummaryListener = (message: SummaryMessage) => void;

/** Carries stored innings summaries to the WebSocket hub, like the other buses. */
export interface SummaryBus {
  publish(message: SummaryMessage): void;
  subscribe(matchId: string, listener: SummaryListener): () => void;
}

export class InMemorySummaryBus implements SummaryBus {
  private readonly emitter = new EventEmitter().setMaxListeners(0);

  publish(message: SummaryMessage): void {
    this.emitter.emit(message.matchId, message);
  }

  subscribe(matchId: string, listener: SummaryListener): () => void {
    this.emitter.on(matchId, listener);
    return () => this.emitter.off(matchId, listener);
  }
}
