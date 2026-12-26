import { EventEmitter } from "node:events";
import type { SimulatorNotice } from "../simulator/control.js";

export type SimulatorListener = (notice: SimulatorNotice) => void;

/** Carries simulator notices (paused, resumed, speed) to the WebSocket hub, like the other buses. */
export interface SimulatorBus {
  publish(notice: SimulatorNotice): void;
  subscribe(matchId: string, listener: SimulatorListener): () => void;
}

export class InMemorySimulatorBus implements SimulatorBus {
  private readonly emitter = new EventEmitter().setMaxListeners(0);

  publish(notice: SimulatorNotice): void {
    this.emitter.emit(notice.matchId, notice);
  }

  subscribe(matchId: string, listener: SimulatorListener): () => void {
    this.emitter.on(matchId, listener);
    return () => this.emitter.off(matchId, listener);
  }
}
