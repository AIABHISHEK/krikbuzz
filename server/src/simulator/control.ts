import { z } from "zod";
import { HttpError } from "../http/errors.js";
import { oversFromBalls } from "../scoring/index.js";
import type { GameState } from "./engine.js";

/** Admin speeds: never slower than one ball every 3 s, the brief's minimum rate. */
export const MIN_ADMIN_INTERVAL_MS = 500;
export const MAX_ADMIN_INTERVAL_MS = 3000;

export const simulatorCommand = z.discriminatedUnion(
  "action",
  [
    z.object({ action: z.literal("pause") }),
    z.object({ action: z.literal("resume") }),
    z.object({ action: z.literal("restart") }),
    z.object({
      action: z.literal("speed"),
      intervalMs: z
        .number({ error: "Give intervalMs in milliseconds" })
        .int("Give whole milliseconds")
        .min(MIN_ADMIN_INTERVAL_MS, `Use at least ${MIN_ADMIN_INTERVAL_MS} ms`)
        .max(MAX_ADMIN_INTERVAL_MS, `Use at most ${MAX_ADMIN_INTERVAL_MS} ms: a ball must come at least every 3 seconds`),
    }),
  ],
  { error: "Use action pause, resume, restart or speed" },
);
export type SimulatorCommand = z.infer<typeof simulatorCommand>;

/** What an admin sees. */
export interface SimulatorStatus {
  matchId: string;
  /** False when another server runs this match's simulator. */
  leader: boolean;
  paused: boolean;
  /** When a pause ends on its own (ISO time), null when not paused. */
  resumesAt: string | null;
  intervalMs: number;
  gameNo: number;
  innings: 1 | 2 | null;
  /** Batting side's score in the current innings, e.g. "34/2". */
  score: string | null;
  overs: string | null;
  gameOver: boolean;
}

/** Sent to fans over the WebSocket when the simulator is paused, resumed, sped up or restarted. */
export interface SimulatorNotice {
  type: "simulator";
  matchId: string;
  paused: boolean;
  resumesAt: string | null;
  intervalMs: number;
}

/** The parts of MatchSimulator the controls use. */
export interface ControlledSimulator {
  readonly status: { matchId: string; leader: boolean; running: boolean; gameNo: number; intervalMs: number };
  readonly game: Readonly<GameState> | null;
  pause(): void;
  resume(): void;
  setSpeed(intervalMs: number): void;
  reset(): Promise<void>;
}

export interface ControlOptions {
  autoResumeMs: number;
  /** Tells fans what changed. */
  publish?: (notice: SimulatorNotice) => void;
  now?: () => number;
}

/**
 * Admin controls for one match's simulator: pause (ending on its own), resume,
 * speed and restart. Only the server that runs the simulator can apply them.
 */
export class SimulatorControl {
  private pausedUntil: number | null = null;
  private resumeTimer: NodeJS.Timeout | null = null;
  private readonly now: () => number;

  constructor(
    private readonly sim: ControlledSimulator,
    private readonly opts: ControlOptions,
  ) {
    this.now = opts.now ?? Date.now;
  }

  status(): SimulatorStatus {
    const { matchId, leader, gameNo, intervalMs } = this.sim.status;
    const game = this.sim.game;
    const paused = this.paused();
    return {
      matchId,
      leader,
      paused,
      resumesAt: paused && this.pausedUntil !== null ? new Date(this.pausedUntil).toISOString() : null,
      intervalMs,
      gameNo,
      innings: game?.innings ?? null,
      score: game ? `${game.runs}/${game.wickets}` : null,
      overs: game ? oversFromBalls(game.legalBalls) : null,
      gameOver: game?.gameOver ?? false,
    };
  }

  notice(): SimulatorNotice {
    const { matchId, paused, resumesAt, intervalMs } = this.status();
    return { type: "simulator", matchId, paused, resumesAt, intervalMs };
  }

  async apply(command: SimulatorCommand): Promise<SimulatorStatus> {
    if (!this.sim.status.leader) {
      throw new HttpError(503, "The simulator is not running on this server yet. Try again in a few seconds.");
    }
    switch (command.action) {
      case "pause":
        this.sim.pause();
        this.armResume();
        break;
      case "resume":
        this.resume();
        break;
      case "speed":
        this.sim.setSpeed(command.intervalMs);
        break;
      case "restart":
        // A new game starts now and plays, even if the old one was paused.
        await this.sim.reset();
        this.resume();
        break;
    }
    this.opts.publish?.(this.notice());
    return this.status();
  }

  /** Stops the auto-resume timer (on shutdown). */
  close(): void {
    this.clearResume();
  }

  /** Paused by an admin: this server leads but is not ticking. */
  private paused(): boolean {
    const { leader, running } = this.sim.status;
    return leader && !running;
  }

  private resume(): void {
    this.clearResume();
    this.sim.resume();
  }

  private armResume(): void {
    this.clearResume();
    this.pausedUntil = this.now() + this.opts.autoResumeMs;
    this.resumeTimer = setTimeout(() => {
      this.resumeTimer = null;
      this.resume();
      this.opts.publish?.(this.notice());
    }, this.opts.autoResumeMs);
    this.resumeTimer.unref();
  }

  private clearResume(): void {
    if (this.resumeTimer) clearTimeout(this.resumeTimer);
    this.resumeTimer = null;
    this.pausedUntil = null;
  }
}
