import { EventEmitter } from "node:events";
import type { ChatMessage } from "../chat/repo.js";

export type ChatListener = (message: ChatMessage) => void;

/** Carries stored chat messages to the WebSocket hub, like the ball bus does for balls. */
export interface ChatBus {
  publish(message: ChatMessage): void;
  subscribe(matchId: string, listener: ChatListener): () => void;
}

export class InMemoryChatBus implements ChatBus {
  private readonly emitter = new EventEmitter().setMaxListeners(0);

  publish(message: ChatMessage): void {
    this.emitter.emit(message.matchId, message);
  }

  subscribe(matchId: string, listener: ChatListener): () => void {
    this.emitter.on(matchId, listener);
    return () => this.emitter.off(matchId, listener);
  }
}
