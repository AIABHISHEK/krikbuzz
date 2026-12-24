import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { insertNextBall, MAX_BALLS_PER_PAGE } from "../src/balls/repo.js";
import { closeDb, pool } from "../src/db.js";
import { ensureMatch, startNextGame } from "../src/matches/repo.js";
import { buildScorecard } from "../src/scoring/scorecard.js";
import type { Ball } from "../src/scoring/types.js";
import { applyBall, initialState, nextDelivery } from "../src/simulator/engine.js";
import { seededRng } from "../src/simulator/rng.js";
import { DEMO_TEAMS } from "../src/simulator/teams.js";
import { innings } from "./scoring/factory.js";

const app = createApp();

afterAll(() => closeDb());

async function newMatch(oversPerInnings = 5) {
  const id = `api-${crypto.randomUUID()}`;
  await ensureMatch({ id, title: "API test", teamA: "IND", teamB: "AUS", oversPerInnings });
  return id;
}

async function insertAll(matchId: string, balls: Ball[], gameNo = 1) {
  for (const { seq: _seq, ...ball } of balls) await insertNextBall(matchId, gameNo, ball);
}

/** 4, wide, bowled, 1: 6 runs for 1 wicket off 3 legal balls. */
function sampleInnings(): Ball[] {
  const { balls, add } = innings(1);
  add({ runs_bat: 4 });
  add({ extras_type: "wide", extras_runs: 1 });
  add({ wicket_kind: "bowled", wicket_player: "A" });
  add({ batter: "C", runs_bat: 1 });
  return balls;
}

describe("GET /api/matches", () => {
  it("lists matches without a token", async () => {
    const id = await newMatch(3);
    const res = await request(app).get("/api/matches");
    expect(res.status).toBe(200);
    const match = res.body.matches.find((m: { id: string }) => m.id === id);
    expect(match).toEqual({
      id,
      title: "API test",
      teamA: "IND",
      teamB: "AUS",
      status: "live",
      oversPerInnings: 3,
      currentGame: 1,
    });
  });
});

describe("GET /api/matches/:id/balls", () => {
  it("returns all balls in seq order as ball messages when since is omitted", async () => {
    const id = await newMatch();
    await insertAll(id, sampleInnings());

    const res = await request(app).get(`/api/matches/${id}/balls`);
    expect(res.status).toBe(200);
    expect(res.body.hasMore).toBe(false);
    expect(res.body.balls.map((b: Ball) => b.seq)).toEqual([1, 2, 3, 4]);
    for (const ball of res.body.balls) {
      expect(ball.type).toBe("ball");
      expect(Number.isInteger(ball.seq)).toBe(true);
      expect(ball.match_id).toBe(id);
    }
    expect(res.body.balls[1]).toMatchObject({ extras_type: "wide", extras_runs: 1, is_legal: false });
  });

  it("returns only balls after since, and nothing past the end", async () => {
    const id = await newMatch();
    await insertAll(id, sampleInnings());

    const after2 = await request(app).get(`/api/matches/${id}/balls?since=2`);
    expect(after2.body.balls.map((b: Ball) => b.seq)).toEqual([3, 4]);

    const pastEnd = await request(app).get(`/api/matches/${id}/balls?since=4`);
    expect(pastEnd.status).toBe(200);
    expect(pastEnd.body).toEqual({ balls: [], hasMore: false });
  });

  it("replays a reconnect from the last seen seq with no gaps or duplicates", async () => {
    const id = await newMatch();
    const all = sampleInnings();
    await insertAll(id, all.slice(0, 2));

    const first = await request(app).get(`/api/matches/${id}/balls?since=0`);
    const lastSeen = first.body.balls.at(-1).seq;

    // Balls bowled while the client was away.
    await insertAll(id, all.slice(2));

    const replay = await request(app).get(`/api/matches/${id}/balls?since=${lastSeen}`);
    const seqs = [...first.body.balls, ...replay.body.balls].map((b: Ball) => b.seq);
    expect(seqs).toEqual([1, 2, 3, 4]);
  });

  it(`pages at ${MAX_BALLS_PER_PAGE} balls with hasMore`, async () => {
    const id = await newMatch();
    // Bulk insert straight into the table; the content does not matter here.
    await pool.query(
      `INSERT INTO balls (match_id, seq, game_no, innings, over_no, ball_in_over, batting_team, batter,
         non_striker, bowler, runs_bat, extras_runs, is_legal)
       SELECT $1, s, 1, 1, 0, 0, 'IND', 'A', 'B', 'X', 0, 0, true FROM generate_series(1, $2::int) AS s`,
      [id, MAX_BALLS_PER_PAGE + 1],
    );

    const page1 = await request(app).get(`/api/matches/${id}/balls?since=0`);
    expect(page1.body.balls).toHaveLength(MAX_BALLS_PER_PAGE);
    expect(page1.body.hasMore).toBe(true);
    expect(page1.body.balls.at(-1).seq).toBe(MAX_BALLS_PER_PAGE);

    const page2 = await request(app).get(`/api/matches/${id}/balls?since=${MAX_BALLS_PER_PAGE}`);
    expect(page2.body.balls.map((b: Ball) => b.seq)).toEqual([MAX_BALLS_PER_PAGE + 1]);
    expect(page2.body.hasMore).toBe(false);
  });

  it("filters to one game with game=<n>, and combines with since", async () => {
    const id = await newMatch();
    await insertAll(id, sampleInnings(), 1); // seq 1-4
    await insertAll(id, sampleInnings(), 2); // seq 5-8

    const game2 = await request(app).get(`/api/matches/${id}/balls?game=2`);
    expect(game2.status).toBe(200);
    expect(game2.body.balls.map((b: Ball) => b.seq)).toEqual([5, 6, 7, 8]);
    expect(game2.body.balls.every((b: { game_no: number }) => b.game_no === 2)).toBe(true);

    const game2After6 = await request(app).get(`/api/matches/${id}/balls?game=2&since=6`);
    expect(game2After6.body.balls.map((b: Ball) => b.seq)).toEqual([7, 8]);

    const noSuchGame = await request(app).get(`/api/matches/${id}/balls?game=9`);
    expect(noSuchGame.body).toEqual({ balls: [], hasMore: false });
  });

  it.each(["0", "-2", "x"])("rejects game=%s with 400", async (game) => {
    const id = await newMatch();
    const res = await request(app).get(`/api/matches/${id}/balls?game=${game}`);
    expect(res.status).toBe(400);
    expect(res.body.details[0].field).toBe("game");
  });

  it.each(["-1", "abc", "1.5", "99999999999"])("rejects since=%s with 400", async (since) => {
    const id = await newMatch();
    const res = await request(app).get(`/api/matches/${id}/balls?since=${since}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Invalid query parameters");
    expect(res.body.details[0].field).toBe("since");
  });

  it("returns 404 for an unknown match", async () => {
    const res = await request(app).get("/api/matches/no-such-match/balls");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Match not found" });
  });
});

describe("GET /api/matches/:id/scorecard", () => {
  it("builds the scorecard of the current game from stored balls", async () => {
    const id = await newMatch();
    await insertAll(id, sampleInnings());

    const res = await request(app).get(`/api/matches/${id}/scorecard`);
    expect(res.status).toBe(200);
    expect(res.body.match.id).toBe(id);
    expect(res.body.gameNo).toBe(1);
    const [first] = res.body.scorecard.innings;
    expect(first).toMatchObject({ innings: 1, runs: 6, wickets: 1, overs: "0.3" });
    expect(res.body.scorecard.result).toBeNull();
  });

  it("starts empty when the match moves to a new game", async () => {
    const id = await newMatch();
    await insertAll(id, sampleInnings());
    await startNextGame(id);

    const res = await request(app).get(`/api/matches/${id}/scorecard`);
    expect(res.body.gameNo).toBe(2);
    expect(res.body.scorecard.innings).toEqual([]);
  });

  it("matches what the web app rebuilds from balls?game=<current>", async () => {
    // The web app runs the same buildScorecard over the balls it loads.
    const id = await newMatch();
    await insertAll(id, sampleInnings(), 1);
    await startNextGame(id);
    let state = initialState(DEMO_TEAMS, 5, 2);
    const rng = seededRng(7);
    while (!state.gameOver) {
      const ball = nextDelivery(state, rng);
      await insertNextBall(id, 2, ball);
      state = applyBall(state, ball);
    }

    const server = await request(app).get(`/api/matches/${id}/scorecard`);
    const balls = await request(app).get(`/api/matches/${id}/balls?game=2`);
    expect(balls.body.hasMore).toBe(false);
    const rebuilt = buildScorecard(balls.body.balls, { oversPerInnings: 5 });
    expect(server.body.scorecard).toEqual(JSON.parse(JSON.stringify(rebuilt)));
    expect(server.body.scorecard.result).not.toBeNull();
  });

  it("returns 404 for an unknown match", async () => {
    const res = await request(app).get("/api/matches/no-such-match/scorecard");
    expect(res.status).toBe(404);
  });
});
