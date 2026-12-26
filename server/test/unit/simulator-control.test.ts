import { afterEach, describe, expect, it, vi } from "vitest";
import { initialState } from "../../src/simulator/engine.js";
import { SimulatorControl, simulatorCommand, type ControlledSimulator, type SimulatorNotice } from "../../src/simulator/control.js";
import { DEMO_TEAMS } from "../../src/simulator/teams.js";

afterEach(() => vi.useRealTimers());

/** Behaves like MatchSimulator's controls, without a database. */
function fakeSim(leader = true) {
  const game = { ...initialState(DEMO_TEAMS, 5, 3), runs: 34, wickets: 2, legalBalls: 14 };
  const sim = {
    running: true,
    intervalMs: 2000,
    gameNo: 3,
    resets: 0,
    get status() {
      return { matchId: "demo", leader, running: leader && sim.running, gameNo: sim.gameNo, intervalMs: sim.intervalMs };
    },
    get game() {
      return leader ? game : null;
    },
    pause: () => void (sim.running = false),
    resume: () => void (sim.running = true),
    setSpeed: (ms: number) => void (sim.intervalMs = ms),
    reset: async () => {
      sim.resets += 1;
      sim.gameNo += 1;
    },
  };
  return sim satisfies ControlledSimulator;
}

function setup(leader = true) {
  const sim = fakeSim(leader);
  const notices: SimulatorNotice[] = [];
  let clock = Date.parse("2026-12-26T10:00:00Z");
  const control = new SimulatorControl(sim, {
    autoResumeMs: 5 * 60_000,
    publish: (n) => notices.push(n),
    now: () => clock,
  });
  return { sim, control, notices, tick: (ms: number) => (clock += ms) };
}

describe("SimulatorControl", () => {
  it("reports the game in progress", () => {
    const { control } = setup();
    expect(control.status()).toEqual({
      matchId: "demo",
      leader: true,
      paused: false,
      resumesAt: null,
      intervalMs: 2000,
      gameNo: 3,
      innings: 1,
      score: "34/2",
      overs: "2.2",
      gameOver: false,
    });
  });

  it("pauses until a set time and tells fans", async () => {
    vi.useFakeTimers();
    const { sim, control, notices } = setup();
    const status = await control.apply({ action: "pause" });
    expect(sim.running).toBe(false);
    expect(status).toMatchObject({ paused: true, resumesAt: "2026-12-26T10:05:00.000Z" });
    expect(notices).toEqual([
      { type: "simulator", matchId: "demo", paused: true, resumesAt: "2026-12-26T10:05:00.000Z", intervalMs: 2000 },
    ]);
  });

  it("resumes on its own after the pause time, and tells fans", async () => {
    vi.useFakeTimers();
    const { sim, control, notices } = setup();
    await control.apply({ action: "pause" });
    vi.advanceTimersByTime(5 * 60_000 - 1);
    expect(sim.running).toBe(false);
    vi.advanceTimersByTime(1);
    expect(sim.running).toBe(true);
    expect(control.status()).toMatchObject({ paused: false, resumesAt: null });
    expect(notices.at(-1)).toMatchObject({ paused: false, resumesAt: null });
  });

  it("resume cancels the automatic resume, so a later pause gets its own full time", async () => {
    vi.useFakeTimers();
    const { sim, control, tick } = setup();
    await control.apply({ action: "pause" });
    vi.advanceTimersByTime(4 * 60_000);
    tick(4 * 60_000);
    await control.apply({ action: "resume" });
    await control.apply({ action: "pause" });
    expect(control.status().resumesAt).toBe("2026-12-26T10:09:00.000Z");
    vi.advanceTimersByTime(60_000);
    expect(sim.running).toBe(false);
  });

  it("changes speed", async () => {
    const { control, notices } = setup();
    expect(await control.apply({ action: "speed", intervalMs: 500 })).toMatchObject({ intervalMs: 500, paused: false });
    expect(notices.at(-1)).toMatchObject({ intervalMs: 500 });
  });

  it("restart starts a new game and plays it, even when paused", async () => {
    vi.useFakeTimers();
    const { sim, control } = setup();
    await control.apply({ action: "pause" });
    const status = await control.apply({ action: "restart" });
    expect(sim.resets).toBe(1);
    expect(status).toMatchObject({ gameNo: 4, paused: false, resumesAt: null });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("refuses with 503 on a server that does not run the simulator", async () => {
    const { control, notices } = setup(false);
    await expect(control.apply({ action: "pause" })).rejects.toMatchObject({ status: 503 });
    expect(control.status()).toMatchObject({ leader: false, paused: false, innings: null, score: null, overs: null });
    expect(notices).toEqual([]);
  });
});

describe("simulatorCommand", () => {
  it("keeps speed between 500 ms and 3 s", () => {
    expect(simulatorCommand.safeParse({ action: "speed", intervalMs: 500 }).success).toBe(true);
    expect(simulatorCommand.safeParse({ action: "speed", intervalMs: 3000 }).success).toBe(true);
    expect(simulatorCommand.safeParse({ action: "speed", intervalMs: 499 }).success).toBe(false);
    expect(simulatorCommand.safeParse({ action: "speed", intervalMs: 3001 }).success).toBe(false);
    expect(simulatorCommand.safeParse({ action: "speed", intervalMs: 1000.5 }).success).toBe(false);
    expect(simulatorCommand.safeParse({ action: "speed" }).success).toBe(false);
  });

  it("knows only its four actions", () => {
    for (const action of ["pause", "resume", "restart"]) expect(simulatorCommand.safeParse({ action }).success).toBe(true);
    expect(simulatorCommand.safeParse({ action: "stop" }).success).toBe(false);
    expect(simulatorCommand.safeParse({}).success).toBe(false);
  });
});
