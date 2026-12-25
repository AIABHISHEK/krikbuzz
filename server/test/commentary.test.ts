import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { insertNextBall } from "../src/balls/repo.js";
import { commentarySince, insertCommentary } from "../src/commentary/repo.js";
import { closeDb, pool } from "../src/db.js";
import { ensureMatch } from "../src/matches/repo.js";
import { innings } from "./scoring/factory.js";

afterAll(() => closeDb());

const app = createApp();

async function matchWithBalls(perGame: number[]) {
  const id = `com-${crypto.randomUUID()}`;
  await ensureMatch({ id, title: "Commentary test", teamA: "IND", teamB: "AUS", oversPerInnings: 5 });
  const seqs: number[] = [];
  for (const [i, count] of perGame.entries()) {
    const { add } = innings(1);
    for (let n = 0; n < count; n++) {
      const { seq: _seq, ...ball } = add();
      seqs.push((await insertNextBall(id, i + 1, ball)).seq);
    }
  }
  return { id, seqs };
}

describe("commentary repo", () => {
  it("keeps the first line for a ball and ignores a second one", async () => {
    const { id } = await matchWithBalls([1]);
    const first = await insertCommentary(id, 1, "First line.", "ai");
    expect(first).toMatchObject({ type: "commentary", matchId: id, seq: 1, text: "First line.", source: "ai" });
    expect(await insertCommentary(id, 1, "Second line.", "template")).toBeNull();
    expect((await commentarySince(id, 0, 10)).map((c) => c.text)).toEqual(["First line."]);
  });

  it("refuses a line for a ball that does not exist", async () => {
    const { id } = await matchWithBalls([1]);
    await expect(insertCommentary(id, 99, "No such ball.", "template")).rejects.toThrow(/foreign key/);
  });

  it("is deleted with its ball", async () => {
    const { id } = await matchWithBalls([1]);
    await insertCommentary(id, 1, "Gone soon.", "template");
    await pool.query("DELETE FROM balls WHERE match_id = $1", [id]);
    expect(await commentarySince(id, 0, 10)).toEqual([]);
  });
});

describe("GET /api/matches/:id/commentary", () => {
  it("returns lines after since, in seq order, for one game if asked", async () => {
    const { id, seqs } = await matchWithBalls([2, 2]);
    for (const seq of [...seqs].reverse()) await insertCommentary(id, seq, `Line ${seq}.`, "template");

    const all = await request(app).get(`/api/matches/${id}/commentary`);
    expect(all.status).toBe(200);
    expect(all.body.hasMore).toBe(false);
    expect(all.body.commentary.map((c: { seq: number }) => c.seq)).toEqual([1, 2, 3, 4]);
    expect(all.body.commentary[0]).toEqual({
      type: "commentary",
      matchId: id,
      seq: 1,
      text: "Line 1.",
      source: "template",
      createdAt: expect.any(String),
    });

    const since = await request(app).get(`/api/matches/${id}/commentary?since=2`);
    expect(since.body.commentary.map((c: { seq: number }) => c.seq)).toEqual([3, 4]);

    const game1 = await request(app).get(`/api/matches/${id}/commentary?game=1`);
    expect(game1.body.commentary.map((c: { seq: number }) => c.seq)).toEqual([1, 2]);
  });

  it("returns an empty list for a ball that has no line yet", async () => {
    const { id } = await matchWithBalls([1]);
    const res = await request(app).get(`/api/matches/${id}/commentary`);
    expect(res.body).toEqual({ commentary: [], hasMore: false });
  });

  it("answers 404 for an unknown match and 400 for a bad since", async () => {
    expect((await request(app).get("/api/matches/no-such-match/commentary")).status).toBe(404);
    const { id } = await matchWithBalls([1]);
    const bad = await request(app).get(`/api/matches/${id}/commentary?since=-1`);
    expect(bad.status).toBe(400);
  });
});
