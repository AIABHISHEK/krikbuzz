import { EventEmitter } from "node:events";
import type { PoolClient } from "pg";
import { ballsOfGame, insertNextBall, type BallRow } from "../balls/repo.js";
import type { ScoreAfter } from "../commentary/facts.js";
import { pool } from "../db.js";
import { ensureMatch, setMatchStatus, startNextGame } from "../matches/repo.js";
import { isLegal, totalRuns } from "../scoring/index.js";
import { applyBall, initialState, nextDelivery, stateFromBalls, type GameState } from "./engine.js";
import type { Rng } from "./rng.js";
import type { Team } from "./teams.js";

export interface SimulatorOptions {
  matchId: string;
  title: string;
  teams: readonly [Team, Team];
  oversPerInnings: number;
  intervalMs: number;
  /** Pause after a result before the next game starts. */
  gapBetweenGamesMs: number;
  /** How often a non-leader instance retries for the lock. */
  lockRetryMs?: number;
  rng?: Rng;
}

export interface SimulatorEvents {
  /** A committed ball, with the batting side's score right after it (in that ball's innings). */
  ball: [BallRow, ScoreAfter];
  gameStart: [{ matchId: string; gameNo: number }];
  gameEnd: [{ matchId: string; gameNo: number }];
  /** The ball just emitted ended an innings (the 2nd innings: the game). */
  inningsEnd: [{ matchId: string; gameNo: number; innings: 1 | 2 }];
  /** This server took the lock and is now driving the match. */
  lead: [{ matchId: string; gameNo: number }];
}

export const MIN_INTERVAL_MS = 100;

/**
 * Drives one always-live match. Only the instance holding the Postgres advisory lock
 * for the match generates balls; others wait and take over if the leader goes away.
 *
 * Every ball is committed to the database before it is emitted, so anything a client
 * receives live can also be replayed from the database.
 *
 * All of the leader's reads and writes go through the same connection that holds the
 * lock. If that connection dies, Postgres frees the lock and the leader's writes fail
 * too, so a leader that lost its lock can never write a ball alongside a new leader.
 */
export class MatchSimulator extends EventEmitter<SimulatorEvents> {
  private readonly opts: Required<Omit<SimulatorOptions, "rng">> & { rng: Rng };
  private lockClient: PoolClient | null = null;
  private timer: NodeJS.Timeout | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private inFlight: Promise<void> = Promise.resolve();
  private running = false;
  private stopped = false;
  private state: GameState | null = null;
  private gameNo = 0;

  constructor(options: SimulatorOptions) {
    super();
    this.opts = { lockRetryMs: 5000, rng: Math.random, ...options };
  }

  get status() {
    return {
      matchId: this.opts.matchId,
      leader: this.lockClient !== null,
      running: this.running,
      gameNo: this.gameNo,
      intervalMs: this.opts.intervalMs,
    };
  }

  /** The game in progress, or null before this instance leads. */
  get game(): Readonly<GameState> | null {
    return this.lockClient ? this.state : null;
  }

  /**
   * Keeps trying to become leader until it succeeds or stop() is called.
   * `initialDelayMs` delays the first attempt (used after losing the lock).
   */
  run(initialDelayMs = 0): void {
    this.stopped = false;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const attempt = async () => {
      this.retryTimer = null;
      if (this.stopped) return;
      const ok = await this.start().catch((err) => {
        console.error(`Simulator ${this.opts.matchId}: start failed:`, err.message);
        return false;
      });
      if (!ok && !this.stopped) this.retryTimer = setTimeout(attempt, this.opts.lockRetryMs);
    };
    if (initialDelayMs > 0) this.retryTimer = setTimeout(attempt, initialDelayMs);
    else void attempt();
  }

  /** Tries once to become leader and start ticking. Returns false if another instance leads. */
  async start(): Promise<boolean> {
    if (this.lockClient) return true;
    const client = await pool.connect();
    const { rows } = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_lock(hashtext($1)) AS ok", [
      this.lockKey(),
    ]);
    if (!rows[0]?.ok) {
      client.release();
      return false;
    }
    this.lockClient = client;
    client.on("error", (err) => this.onLockLost(client, err));

    try {
      await this.loadAndBegin();
    } catch (err) {
      await this.releaseLock();
      throw err;
    }
    this.emit("lead", { matchId: this.opts.matchId, gameNo: this.gameNo });
    return true;
  }

  private async loadAndBegin(): Promise<void> {
    const db = this.lockClient!;
    const [teamA, teamB] = this.opts.teams;
    const match = await ensureMatch(
      {
      id: this.opts.matchId,
      title: this.opts.title,
      teamA: teamA.name,
      teamB: teamB.name,
      oversPerInnings: this.opts.oversPerInnings,
      },
      db,
    );
    // The stored row is the source of truth, so a restart resumes the same game.
    this.opts.oversPerInnings = match.overs_per_innings;
    this.gameNo = match.current_game;
    const balls = await ballsOfGame(match.id, this.gameNo, db);
    this.state = stateFromBalls(this.opts.teams, this.opts.oversPerInnings, this.gameNo, balls);

    this.running = true;
    if (this.state.gameOver) {
      await setMatchStatus(match.id, "completed", db);
      this.schedule(this.opts.gapBetweenGamesMs);
    } else {
      await setMatchStatus(match.id, "live", db);
      // Keep the beat after a takeover: wait only what is left of the interval since the
      // last stored ball (the old leader may have stopped a second ago, or long ago).
      const last = balls.at(-1);
      const sinceLast = last ? Date.now() - new Date(last.created_at).getTime() : 0;
      this.schedule(Math.min(this.opts.intervalMs, Math.max(0, this.opts.intervalMs - sinceLast)));
    }
    console.log(`Simulator ${match.id}: leading, game ${this.gameNo}, ${balls.length} balls restored`);
  }

  pause(): void {
    this.running = false;
    this.clearTimer();
  }

  resume(): void {
    if (!this.lockClient || this.running) return;
    this.running = true;
    this.schedule(this.opts.intervalMs);
  }

  /** Changes the time between balls. A ball already waiting is rescheduled at the new speed. */
  setSpeed(intervalMs: number): void {
    this.opts.intervalMs = Math.max(MIN_INTERVAL_MS, Math.round(intervalMs));
    // Only a waiting timer is moved; a ball being written schedules the next one itself.
    if (this.running && this.timer && !this.state?.gameOver) this.schedule(this.opts.intervalMs);
  }

  /** Abandons the current game and starts a new one now. */
  async reset(): Promise<void> {
    if (!this.lockClient) throw new Error("Not the simulator leader");
    // Stop the timer first: the lock connection runs one thing at a time, and a tick
    // starting mid-reset would interleave with it.
    this.clearTimer();
    await this.inFlight;
    await this.beginNextGame();
    if (this.running) this.schedule(this.opts.intervalMs);
  }

  /** Stops ticking, waits for any ball being written, and releases the lock. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.pause();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    await this.inFlight;
    await this.releaseLock();
  }

  private lockKey(): string {
    return `krikbuzz:simulator:${this.opts.matchId}`;
  }

  private schedule(delayMs: number): void {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.inFlight = this.tick();
    }, delayMs);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private async tick(): Promise<void> {
    this.timer = null;
    const db = this.lockClient;
    if (!this.running || !this.state || !db) return;
    const startedAt = Date.now();

    try {
      if (this.state.gameOver) {
        await this.beginNextGame();
      } else {
        const delivery = nextDelivery(this.state, this.opts.rng);
        // Work out the state first (pure), so the store knows whether this ball ends the over.
        const next = applyBall(this.state, delivery);
        const endsOver =
          next.gameOver || next.innings !== this.state.innings || next.overNo !== this.state.overNo;
        const row = await insertNextBall(this.opts.matchId, this.gameNo, delivery, db, { endsOver });
        // From the state before the ball: `next` may already be the next innings.
        const prev = this.state;
        const score: ScoreAfter = {
          runs: prev.runs + totalRuns(delivery),
          wickets: prev.wickets + (delivery.wicket_kind ? 1 : 0),
          legalBalls: prev.legalBalls + (isLegal(delivery) ? 1 : 0),
          target: prev.target,
          oversPerInnings: prev.oversPerInnings,
        };
        this.state = next;
        this.emit("ball", row, score);
        if (next.gameOver || next.innings !== prev.innings) {
          this.emit("inningsEnd", { matchId: this.opts.matchId, gameNo: this.gameNo, innings: prev.innings });
        }

        if (this.state.gameOver) {
          await setMatchStatus(this.opts.matchId, "completed", db);
          this.emit("gameEnd", { matchId: this.opts.matchId, gameNo: this.gameNo });
          if (this.running) this.schedule(this.opts.gapBetweenGamesMs);
          return;
        }
      }
    } catch (err) {
      // A failed write leaves the state unchanged; the next tick simply tries again.
      console.error(`Simulator ${this.opts.matchId}: tick failed:`, (err as Error).message);
    }

    if (this.running) this.schedule(Math.max(0, this.opts.intervalMs - (Date.now() - startedAt)));
  }

  private async beginNextGame(): Promise<void> {
    const db = this.lockClient;
    if (!db) throw new Error("Not the simulator leader");
    this.gameNo = await startNextGame(this.opts.matchId, db);
    this.state = initialState(this.opts.teams, this.opts.oversPerInnings, this.gameNo);
    this.emit("gameStart", { matchId: this.opts.matchId, gameNo: this.gameNo });
  }

  private onLockLost(client: PoolClient, err: Error): void {
    if (this.lockClient !== client) return;
    console.error(`Simulator ${this.opts.matchId}: lock connection lost:`, err.message);
    this.pause();
    this.lockClient = null;
    client.release(true); // destroy the broken connection; its session lock is gone with it
    // Back off for one retry interval: an instance whose DB connection just failed should
    // let a healthy follower take over rather than race to grab the lock straight back.
    if (!this.stopped) this.run(this.opts.lockRetryMs);
  }

  private async releaseLock(): Promise<void> {
    const client = this.lockClient;
    this.lockClient = null;
    if (!client) return;
    try {
      await client.query("SELECT pg_advisory_unlock(hashtext($1))", [this.lockKey()]);
    } catch {
      // The session is gone, so the lock is already released.
    } finally {
      client.release();
    }
  }
}
