import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { closeDb, pool } from "../src/db.js";
import { ensureMatch } from "../src/matches/repo.js";
import { seededRng } from "../src/simulator/rng.js";
import { MatchSimulator } from "../src/simulator/simulator.js";
import { DEMO_TEAMS } from "../src/simulator/teams.js";
import { insertSummary, summariesOf } from "../src/summary/repo.js";

afterAll(() => closeDb());

async function newMatch() {
  const id = `sum-${crypto.randomUUID()}`;
  await ensureMatch({ id, title: "Summary test", teamA: "IND", teamB: "AUS", oversPerInnings: 5 });
  return id;
}

const input = (matchId: string, innings: 1 | 2, summary = `Innings ${innings}.`) => ({
  matchId,
  game: 1,
  innings,
  summary,
  highlights: ["One.", "Two.", "Three."] as const,
  source: "template" as const,
});

describe("innings summaries store", () => {
  it("keeps the first summary of an innings", async () => {
    const id = await newMatch();
    const first = await insertSummary(input(id, 1, "First."));
    expect(first).toMatchObject({ type: "summary", matchId: id, game: 1, innings: 1, summary: "First.", highlights: ["One.", "Two.", "Three."] });
    expect(await insertSummary(input(id, 1, "Second."))).toBeNull();
    expect((await summariesOf(id, 1)).map((s) => s.summary)).toEqual(["First."]);
  });

  it("refuses anything but exactly 3 highlights", async () => {
    const id = await newMatch();
    await expect(
      pool.query(
        `INSERT INTO innings_summaries (match_id, game_no, innings, summary, highlights, source) VALUES ($1, 1, 1, 'x', '["a","b"]', 'ai')`,
        [id],
      ),
    ).rejects.toThrow(/check constraint/);
  });
});

describe("GET /api/matches/:id/summaries", () => {
  const app = createApp();

  it("returns the current game's summaries, 1st innings first, or another game's with ?game", async () => {
    const id = await newMatch();
    expect((await request(app).get(`/api/matches/${id}/summaries`)).body).toEqual({ game: 1, summaries: [] });
    await insertSummary(input(id, 2));
    await insertSummary(input(id, 1));
    await insertSummary({ ...input(id, 1), game: 2, summary: "Other game." });
    const res = await request(app).get(`/api/matches/${id}/summaries`);
    expect(res.status).toBe(200);
    expect(res.body.summaries.map((s: { innings: number }) => s.innings)).toEqual([1, 2]);
    expect((await request(app).get(`/api/matches/${id}/summaries?game=2`)).body).toMatchObject({
      game: 2,
      summaries: [{ summary: "Other game.", innings: 1 }],
    });
  });

  it("answers 404 for an unknown match and 400 for a bad game", async () => {
    expect((await request(app).get("/api/matches/no-such-match/summaries")).status).toBe(404);
    const id = await newMatch();
    expect((await request(app).get(`/api/matches/${id}/summaries?game=zero`)).status).toBe(400);
  });
});

describe("MatchSimulator inningsEnd", () => {
  it("fires once per innings, right after the innings' last ball", async () => {
    const matchId = `sum-sim-${crypto.randomUUID()}`;
    const sim = new MatchSimulator({
      matchId,
      title: "Summary sim",
      teams: DEMO_TEAMS,
      oversPerInnings: 1,
      intervalMs: 2,
      gapBetweenGamesMs: 2,
      rng: seededRng(3),
    });
    const events: string[] = [];
    let last = { innings: 0, game: 0 };
    sim.on("ball", (b) => (last = { innings: b.innings, game: b.game_no }));
    sim.on("inningsEnd", (e) => events.push(`${e.gameNo}:${e.innings} after ${last.game}:${last.innings}`));
    const twoGames = new Promise<void>((resolve) => sim.on("gameStart", (g) => g.gameNo === 3 && resolve()));
    expect(await sim.start()).toBe(true);
    await twoGames;
    await sim.stop();
    expect(events).toEqual(["1:1 after 1:1", "1:2 after 1:2", "2:1 after 2:1", "2:2 after 2:2"]);
  });
});
