import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth/password.js";
import { signToken } from "../src/auth/tokens.js";
import { closeDb, pool } from "../src/db.js";
import { ensureMatch } from "../src/matches/repo.js";
import { SimulatorControl, type SimulatorNotice } from "../src/simulator/control.js";
import { seededRng } from "../src/simulator/rng.js";
import { MatchSimulator } from "../src/simulator/simulator.js";
import { DEMO_TEAMS } from "../src/simulator/teams.js";
import { insertUser, type Role } from "../src/users/repo.js";

afterAll(() => closeDb());

async function tokenFor(role: Role) {
  const user = await insertUser({
    email: `sim-${role}-${crypto.randomUUID()}@example.com`,
    name: role === "admin" ? "Admin" : "Fan",
    passwordHash: await hashPassword("password123"),
    role,
  });
  return signToken(user);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function ballCount(matchId: string) {
  const { rows } = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM balls WHERE match_id = $1", [matchId]);
  return rows[0]!.n;
}

/** A real simulator on its own match, ticking every 20 ms, with admin controls. */
async function setup(intervalMs = 20) {
  const matchId = `simctl-${crypto.randomUUID()}`;
  // As for demo, whose row stays after the first run: a server that is not leading still finds it.
  await ensureMatch({ id: matchId, title: "Simulate test", teamA: DEMO_TEAMS[0].name, teamB: DEMO_TEAMS[1].name, oversPerInnings: 5 });
  const sim = new MatchSimulator({
    matchId,
    title: "Simulate test",
    teams: DEMO_TEAMS,
    oversPerInnings: 5,
    intervalMs,
    gapBetweenGamesMs: 20,
    rng: seededRng(7),
  });
  const notices: SimulatorNotice[] = [];
  const control = new SimulatorControl(sim, { autoResumeMs: 60_000, publish: (n) => notices.push(n) });
  const app = createApp({ simulator: { controlFor: (id) => (id === matchId ? control : null) } });
  const [admin, fan] = await Promise.all([tokenFor("admin"), tokenFor("fan")]);
  const post = (body: unknown, token = admin, id = matchId) =>
    request(app).post(`/api/matches/${id}/simulate`).set("Authorization", `Bearer ${token}`).send(body as object);
  const get = (token = admin) => request(app).get(`/api/matches/${matchId}/simulate`).set("Authorization", `Bearer ${token}`);
  return { matchId, sim, control, notices, app, admin, fan, post, get };
}

describe("/api/matches/:id/simulate", () => {
  it("is for admins only: 401 without a token, 403 for a fan", async () => {
    const { app, matchId, fan, post, get } = await setup();
    expect((await request(app).post(`/api/matches/${matchId}/simulate`).send({ action: "pause" })).status).toBe(401);
    expect((await request(app).get(`/api/matches/${matchId}/simulate`)).status).toBe(401);
    const res = await post({ action: "pause" }, fan);
    expect(res.status).toBe(403);
    expect((await get(fan)).status).toBe(403);
  });

  it("answers 503 before this server runs the simulator", async () => {
    const { post, get } = await setup();
    const res = await post({ action: "pause" });
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/not running on this server/);
    expect((await get()).body).toMatchObject({ leader: false, paused: false });
  });

  it("pauses, resumes, changes speed and restarts the real simulator", async () => {
    const { sim, control, matchId, notices, post, get } = await setup();
    expect(await sim.start()).toBe(true);
    try {
      await sleep(150);

      const paused = await post({ action: "pause" });
      expect(paused.status).toBe(200);
      expect(paused.body).toMatchObject({ matchId, leader: true, paused: true, gameNo: 1, innings: 1 });
      expect(Date.parse(paused.body.resumesAt) - Date.now()).toBeGreaterThan(55_000);
      await sleep(60); // a ball already being written may still land
      const atPause = await ballCount(matchId);
      expect(atPause).toBeGreaterThan(0);
      await sleep(150);
      expect(await ballCount(matchId)).toBe(atPause);
      expect((await get()).body).toMatchObject({ paused: true });

      expect((await post({ action: "resume" })).body).toMatchObject({ paused: false, resumesAt: null });
      await sleep(150);
      expect(await ballCount(matchId)).toBeGreaterThan(atPause);

      expect((await post({ action: "speed", intervalMs: 3000 })).body).toMatchObject({ intervalMs: 3000 });
      expect(sim.status.intervalMs).toBe(3000);

      const restarted = await post({ action: "restart" });
      expect(restarted.body).toMatchObject({ gameNo: 2, innings: 1, score: "0/0", overs: "0.0", paused: false });
      expect(notices.map((n) => n.paused)).toEqual([true, false, false, false]);
    } finally {
      control.close();
      await sim.stop();
    }
  });

  it("rejects a bad command with 400 and the field", async () => {
    const { post } = await setup();
    const tooSlow = await post({ action: "speed", intervalMs: 5000 });
    expect(tooSlow.status).toBe(400);
    expect(tooSlow.body.details).toEqual([
      { field: "intervalMs", message: "Use at most 3000 ms: a ball must come at least every 3 seconds" },
    ]);
    const unknown = await post({ action: "stop" });
    expect(unknown.status).toBe(400);
    expect(unknown.body.details[0].message).toBe("Use action pause, resume, restart or speed");
  });

  it("answers 404 for an unknown match, and for a match with no simulator", async () => {
    const { post } = await setup();
    expect((await post({ action: "pause" }, undefined, "no-such-match")).body).toEqual({ error: "Match not found" });
    const other = `simctl-${crypto.randomUUID()}`;
    await ensureMatch({ id: other, title: "No simulator", teamA: "IND", teamB: "AUS", oversPerInnings: 5 });
    const res = await post({ action: "pause" }, undefined, other);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "This match has no simulator" });
  });
});

describe("MatchSimulator.setSpeed", () => {
  it("moves the ball already waiting, so a faster speed applies at once", async () => {
    const { sim, matchId } = await setup(60_000);
    expect(await sim.start()).toBe(true);
    try {
      await sleep(100);
      expect(await ballCount(matchId)).toBe(0);
      sim.setSpeed(100);
      await sleep(400);
      expect(await ballCount(matchId)).toBeGreaterThan(0);
    } finally {
      await sim.stop();
    }
  });
});

describe("MatchSimulator takeover", () => {
  it("keeps the beat: a new leader waits only what is left of the interval since the last ball", async () => {
    const { sim: first, matchId } = await setup(1000);
    expect(await first.start()).toBe(true);
    await new Promise<void>((resolve) => first.once("ball", () => resolve()));
    await first.stop();
    await sleep(700);

    const second = new MatchSimulator({
      matchId,
      title: "Simulate test",
      teams: DEMO_TEAMS,
      oversPerInnings: 5,
      intervalMs: 1000,
      gapBetweenGamesMs: 20,
      rng: seededRng(8),
    });
    const startedAt = Date.now();
    const firstBall = new Promise<number>((resolve) => second.once("ball", () => resolve(Date.now() - startedAt)));
    try {
      expect(await second.start()).toBe(true);
      // About 300 ms are left of the second since the last ball, not a whole new second.
      expect(await firstBall).toBeLessThan(700);
    } finally {
      await second.stop();
    }
  });
});
