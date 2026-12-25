import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { insertNextBall } from "../src/balls/repo.js";
import { closeDb, pool } from "../src/db.js";
import { ensureMatch, setMatchStatus, startNextGame } from "../src/matches/repo.js";
import { settleOver } from "../src/predictions/repo.js";
import type { Ball } from "../src/scoring/types.js";
import { innings } from "./scoring/factory.js";

const app = createApp();
afterAll(() => closeDb());

async function newMatch(oversPerInnings = 5) {
  const id = `pred-${crypto.randomUUID()}`;
  await ensureMatch({ id, title: "Prediction test", teamA: "IND", teamB: "AUS", oversPerInnings });
  return id;
}

async function fan(name = "Fan") {
  const res = await request(app)
    .post("/api/auth/signup")
    .send({ email: `${crypto.randomUUID()}@example.com`, password: "password123", name });
  return { token: res.body.token as string, id: res.body.user.id as string, name };
}

function predict(matchId: string, token: string | null, body: object) {
  const req = request(app).post(`/api/matches/${matchId}/predictions`).send(body);
  return token ? req.set("Authorization", `Bearer ${token}`) : req;
}

/** Stores balls; the last one is marked as ending its over, the way the simulator does. */
async function bowl(matchId: string, balls: Ball[], { gameNo = 1, endsOver = true } = {}) {
  for (const [i, { seq: _seq, ...ball }] of balls.entries()) {
    await insertNextBall(matchId, gameNo, ball, undefined, { endsOver: endsOver && i === balls.length - 1 });
  }
}

/** One over of six legal balls with these runs off the bat. */
function over(runs: number[], inningsNo: 1 | 2 = 1, skipOvers = 0): Ball[] {
  const { balls, add } = innings(inningsNo);
  for (let i = 0; i < skipOvers * 6; i++) add();
  balls.length = 0;
  for (const r of runs) add({ runs_bat: r });
  return balls;
}

async function pointsOf(matchId: string) {
  const { rows } = await pool.query<{ bucket: string; points: number | null }>(
    "SELECT bucket, points FROM predictions WHERE match_id = $1 ORDER BY bucket",
    [matchId],
  );
  return rows;
}

describe("POST /api/matches/:id/predictions", () => {
  it("needs a signed-in fan", async () => {
    const id = await newMatch();
    const res = await predict(id, null, { innings: 1, over: 0, bucket: "0-5" });
    expect(res.status).toBe(401);
  });

  it.each([
    [{ innings: 3, over: 0, bucket: "0-5" }, "innings"],
    [{ innings: 1, over: -1, bucket: "0-5" }, "over"],
    [{ innings: 1, over: 1.5, bucket: "0-5" }, "over"],
    [{ innings: 1, over: "1", bucket: "0-5" }, "over"],
    [{ innings: 1, over: 0, bucket: "5-10" }, "bucket"],
    [{ innings: 1, over: 0 }, "bucket"],
  ])("rejects %o with 400 on %s", async (body, field) => {
    const id = await newMatch();
    const { token } = await fan();
    const res = await predict(id, token, body);
    expect(res.status).toBe(400);
    expect(res.body.details.map((d: { field: string }) => d.field)).toContain(field);
  });

  it("returns 404 for an unknown match", async () => {
    const { token } = await fan();
    const res = await predict("no-such-match", token, { innings: 1, over: 0, bucket: "0-5" });
    expect(res.status).toBe(404);
  });

  it("stores a prediction for an over that has not started", async () => {
    const id = await newMatch();
    const { token } = await fan();
    const res = await predict(id, token, { innings: 1, over: 2, bucket: "6-10" });
    expect(res.status).toBe(201);
    expect(res.body.prediction).toMatchObject({ matchId: id, gameNo: 1, innings: 1, over: 2, bucket: "6-10", points: null });
  });

  it("allows one prediction per fan per over (409 returns the existing one)", async () => {
    const id = await newMatch();
    const a = await fan();
    const b = await fan();
    expect((await predict(id, a.token, { innings: 1, over: 0, bucket: "0-5" })).status).toBe(201);
    const again = await predict(id, a.token, { innings: 1, over: 0, bucket: "11+" });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: "You already predicted this over", prediction: { bucket: "0-5" } });
    // Another fan, and the same fan on another over, are fine.
    expect((await predict(id, b.token, { innings: 1, over: 0, bucket: "11+" })).status).toBe(201);
    expect((await predict(id, a.token, { innings: 1, over: 1, bucket: "11+" })).status).toBe(201);
    expect(await pointsOf(id)).toHaveLength(3);
  });

  it("never stores two when the same fan sends twice at once", async () => {
    const id = await newMatch();
    const { token } = await fan();
    const results = await Promise.all(
      Array.from({ length: 8 }, () => predict(id, token, { innings: 1, over: 0, bucket: "0-5" })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409, 409, 409, 409]);
    expect(await pointsOf(id)).toHaveLength(1);
  });

  it("locks an over once its first ball is stored, and every earlier over", async () => {
    const id = await newMatch();
    const { token } = await fan();
    const { balls, add } = innings(1);
    for (let i = 0; i < 7; i++) add({ runs_bat: 1 }); // over 0 complete, first ball of over 1
    await bowl(id, balls, { endsOver: false });

    for (const o of [0, 1]) {
      const res = await predict(id, token, { innings: 1, over: o, bucket: "0-5" });
      expect(res.status).toBe(422);
      expect(res.body.error).toBe("This over has started, so predictions for it are locked");
    }
    expect((await predict(id, token, { innings: 1, over: 2, bucket: "0-5" })).status).toBe(201);
    expect((await predict(id, token, { innings: 2, over: 0, bucket: "0-5" })).status).toBe(201);
  });

  it("locks the rest of the 1st innings once the 2nd has started (e.g. after an all-out)", async () => {
    const id = await newMatch();
    const { token } = await fan();
    await bowl(id, over([0], 2), { endsOver: false });
    const res = await predict(id, token, { innings: 1, over: 4, bucket: "0-5" });
    expect(res.status).toBe(422);
  });

  it("rejects an over past the end of the innings", async () => {
    const id = await newMatch(5);
    const { token } = await fan();
    const res = await predict(id, token, { innings: 1, over: 5, bucket: "0-5" });
    expect(res.status).toBe(422);
    expect(res.body.error).toBe("This game has no such over");
  });

  it("sends predictions to the next game while a game is finished", async () => {
    const id = await newMatch();
    const { token } = await fan();
    await bowl(id, over([1, 1, 1, 1, 1, 1]), { endsOver: false });
    await setMatchStatus(id, "completed");
    const res = await predict(id, token, { innings: 1, over: 0, bucket: "0-5" });
    expect(res.status).toBe(201);
    expect(res.body.prediction.gameNo).toBe(2);
  });

  it("waits for a ball being stored, then refuses that over", async () => {
    // Hold a ball's transaction open the way insertNextBall does: match row FOR UPDATE.
    const id = await newMatch();
    const { token } = await fan();
    const holder = await pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM matches WHERE id = $1 FOR UPDATE", [id]);
      await holder.query(
        `INSERT INTO balls (match_id, seq, game_no, innings, over_no, ball_in_over, batting_team, batter,
           non_striker, bowler, runs_bat, is_legal)
         VALUES ($1, 1, 1, 1, 0, 0, 'IND', 'A', 'B', 'X', 0, true)`,
        [id],
      );
      let settled = false;
      const pending = predict(id, token, { innings: 1, over: 0, bucket: "0-5" }).then((r) => {
        settled = true;
        return r;
      });
      await new Promise((r) => setTimeout(r, 300));
      expect(settled).toBe(false); // blocked on the match row
      await holder.query("COMMIT");
      const res = await pending;
      expect(res.status).toBe(422);
    } finally {
      holder.release();
    }
  });
});

describe("scoring an over", () => {
  it("scores every prediction when the over's last ball is stored: 10, 3 or 0", async () => {
    const id = await newMatch();
    const fans = await Promise.all([fan("A"), fan("B"), fan("C")]);
    await predict(id, fans[0].token, { innings: 1, over: 0, bucket: "6-10" });
    await predict(id, fans[1].token, { innings: 1, over: 0, bucket: "0-5" });
    await predict(id, fans[2].token, { innings: 1, over: 0, bucket: "11+" });

    const balls = over([1, 2, 0, 4, 0, 1]); // 8 runs
    await bowl(id, balls.slice(0, 5), { endsOver: false });
    expect((await pointsOf(id)).map((p) => p.points)).toEqual([null, null, null]);
    await bowl(id, balls.slice(5));
    expect(await pointsOf(id)).toEqual([
      { bucket: "0-5", points: 3 },
      { bucket: "11+", points: 3 },
      { bucket: "6-10", points: 10 },
    ]);
  });

  it("counts extras, and scores an over cut short on the runs it had", async () => {
    const id = await newMatch();
    const { token } = await fan();
    await predict(id, token, { innings: 1, over: 0, bucket: "0-5" });
    const { balls, add } = innings(1);
    add({ extras_type: "wide", extras_runs: 5 });
    add({ runs_bat: 6 }); // 11 so far, then the innings ends mid-over
    await bowl(id, balls);
    expect(await pointsOf(id)).toEqual([{ bucket: "0-5", points: 0 }]);
  });

  it("scores each over once, even if asked again", async () => {
    const id = await newMatch();
    const { token } = await fan();
    await predict(id, token, { innings: 1, over: 0, bucket: "0-5" });
    await bowl(id, over([0, 0, 0, 0, 0, 0]));
    // A later ball in the same over (impossible in play) must not re-score it.
    await pool.query("UPDATE balls SET runs_bat = 6 WHERE match_id = $1", [id]);
    await settleOver(pool, id, 1, 1, 0);
    expect(await pointsOf(id)).toEqual([{ bucket: "0-5", points: 10 }]);
  });

  it("only touches the over that ended", async () => {
    const id = await newMatch();
    const { token } = await fan();
    await predict(id, token, { innings: 1, over: 1, bucket: "0-5" });
    await bowl(id, over([0, 0, 0, 0, 0, 0]));
    expect(await pointsOf(id)).toEqual([{ bucket: "0-5", points: null }]);
  });
});

describe("GET /api/matches/:id/predictions/me", () => {
  it("lists the fan's own predictions for the current game", async () => {
    const id = await newMatch();
    const me = await fan();
    const other = await fan();
    await predict(id, me.token, { innings: 1, over: 1, bucket: "11+" });
    await predict(id, me.token, { innings: 1, over: 0, bucket: "0-5" });
    await predict(id, other.token, { innings: 1, over: 0, bucket: "6-10" });

    const res = await request(app).get(`/api/matches/${id}/predictions/me`).set("Authorization", `Bearer ${me.token}`);
    expect(res.status).toBe(200);
    expect(res.body.gameNo).toBe(1);
    expect(res.body.predictions.map((p: { over: number; bucket: string }) => [p.over, p.bucket])).toEqual([
      [0, "0-5"],
      [1, "11+"],
    ]);
  });

  it("needs a token", async () => {
    const id = await newMatch();
    expect((await request(app).get(`/api/matches/${id}/predictions/me`)).status).toBe(401);
  });
});

describe("GET /api/matches/:id/leaderboard", () => {
  async function scoredGame() {
    const id = await newMatch();
    const [asha, ben, cy, dev] = await Promise.all([fan("Asha"), fan("Ben"), fan("Cy"), fan("Dev")]);
    await predict(id, asha.token, { innings: 1, over: 0, bucket: "6-10" }); // 10
    await predict(id, ben.token, { innings: 1, over: 0, bucket: "0-5" }); // 3
    await predict(id, cy.token, { innings: 1, over: 0, bucket: "11+" }); // 3
    await predict(id, dev.token, { innings: 1, over: 1, bucket: "11+" }); // not scored yet
    await bowl(id, over([1, 2, 0, 4, 0, 1]));
    return { id, asha, ben, cy, dev };
  }

  it("ranks fans of the current game; ties share a rank; public", async () => {
    const { id } = await scoredGame();
    const res = await request(app).get(`/api/matches/${id}/leaderboard`);
    expect(res.status).toBe(200);
    expect(res.body.gameNo).toBe(1);
    expect(res.body.me).toBeNull();
    expect(res.body.total).toBe(4);
    expect(res.body.leaderboard).toEqual([
      { rank: 1, name: "Asha", points: 10, predictions: 1, you: false },
      { rank: 2, name: "Ben", points: 3, predictions: 1, you: false },
      { rank: 2, name: "Cy", points: 3, predictions: 1, you: false },
      { rank: 4, name: "Dev", points: 0, predictions: 1, you: false },
    ]);
  });

  it("marks the signed-in fan and returns their row", async () => {
    const { id, cy } = await scoredGame();
    const res = await request(app).get(`/api/matches/${id}/leaderboard`).set("Authorization", `Bearer ${cy.token}`);
    expect(res.body.me).toEqual({ rank: 2, name: "Cy", points: 3, predictions: 1, you: true });
    expect(res.body.leaderboard.filter((r: { you: boolean }) => r.you)).toHaveLength(1);
  });

  it("treats a bad token as signed out", async () => {
    const { id } = await scoredGame();
    const res = await request(app).get(`/api/matches/${id}/leaderboard`).set("Authorization", "Bearer nope");
    expect(res.status).toBe(200);
    expect(res.body.me).toBeNull();
  });

  it("shows only the current game, with ?game=<n> for another", async () => {
    const { id } = await scoredGame();
    await startNextGame(id);
    const current = await request(app).get(`/api/matches/${id}/leaderboard`);
    expect(current.body).toMatchObject({ gameNo: 2, leaderboard: [], total: 0 });
    const first = await request(app).get(`/api/matches/${id}/leaderboard?game=1`);
    expect(first.body.leaderboard[0]).toMatchObject({ name: "Asha", points: 10 });
  });

  it("returns 404 for an unknown match and 400 for a bad game", async () => {
    expect((await request(app).get("/api/matches/no-such-match/leaderboard")).status).toBe(404);
    const id = await newMatch();
    expect((await request(app).get(`/api/matches/${id}/leaderboard?game=0`)).status).toBe(400);
  });
});
