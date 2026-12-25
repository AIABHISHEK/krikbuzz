import { EventEmitter } from "node:events";
import type { CommentaryMessage } from "../commentary/repo.js";

export type CommentaryListener = (message: CommentaryMessage) => void;

/** Carries stored commentary lines to the WebSocket hub, like the ball and chat buses. */
export interface CommentaryBus {
  publish(message: CommentaryMessage): void;
  subscribe(matchId: string, listener: CommentaryListener): () => void;
}

export class InMemoryCommentaryBus implements CommentaryBus {
  private readonly emitter = new EventEmitter().setMaxListeners(0);

  publish(message: CommentaryMessage): void {
    this.emitter.emit(message.matchId, message);
  }

  subscribe(matchId: string, listener: CommentaryListener): () => void {
    this.emitter.on(matchId, listener);
    return () => this.emitter.off(matchId, listener);
  }
}
