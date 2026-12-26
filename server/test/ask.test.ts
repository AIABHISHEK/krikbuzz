import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { AskService } from "../src/ask/service.js";
import { insertNextBall } from "../src/balls/repo.js";
import { MemoryRateLimiter } from "../src/chat/rateLimit.js";
import { closeDb } from "../src/db.js";
import { ensureMatch } from "../src/matches/repo.js";
import { innings } from "./scoring/factory.js";

afterAll(() => closeDb());

function setup(limit = 5) {
  const service = new AskService({
    // No network: a fake AI that answers with a fact it was given.
    answerer: { answer: async (_q, facts) => ({ status: "answer", answer: `${facts.innings[0]?.batting_team} are batting.` }) },
    roster: ["Arin Vale"],
  });
  return createApp({ ask: { service, limiter: new MemoryRateLimiter(limit, 60_000), limitText: `${limit} questions a minute` } });
}

async function newMatch(balls = 0) {
  const id = `ask-${crypto.randomUUID()}`;
  await ensureMatch({ id, title: "Ask test", teamA: "IND", teamB: "AUS", oversPerInnings: 5 });
  const { add } = innings(1);
  for (let i = 0; i < balls; i++) {
    const { seq: _seq, ...ball } = add({ batter: "Arin Vale", runs_bat: i === 0 ? 6 : 1 });
    await insertNextBall(id, 1, ball);
  }
  return id;
}

const ask = (app: ReturnType<typeof setup>, id: string, body: unknown, token?: string) => {
  const req = request(app).post(`/api/matches/${id}/ask`).send(body as object);
  return token ? req.set("Authorization", `Bearer ${token}`) : req;
};

describe("POST /api/matches/:id/ask", () => {
  it("answers without a token, in the contract shape", async () => {
    const app = setup();
    const id = await newMatch(3);
    const res = await ask(app, id, { question: "How many sixes?" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      answer: "1 six in this game: 1 by IND.",
      refused: false,
      source: "rules",
      asOf: { game: 1, innings: 1, overs: "0.3" },
    });
  });

  it("sends other questions to the AI with the game's facts", async () => {
    const app = setup();
    const id = await newMatch(1);
    const res = await ask(app, id, { question: "Who is batting?" });
    expect(res.body).toMatchObject({ answer: "IND are batting.", refused: false, source: "ai" });
  });

  it("answers before the first ball", async () => {
    const app = setup();
    const id = await newMatch(0);
    const res = await ask(app, id, { question: "What's the score?" });
    expect(res.body).toEqual({
      answer: "This game hasn't started yet.",
      refused: false,
      source: "rules",
      asOf: { game: 1, innings: null, overs: null },
    });
  });

  it.each([
    [{}, "Write a question"],
    [{ question: "   " }, "Write a question"],
    [{ question: "x".repeat(201) }, "Use at most 200 characters"],
  ])("refuses %j with 400", async (body, message) => {
    const app = setup();
    const id = await newMatch();
    const res = await ask(app, id, body);
    expect(res.status).toBe(400);
    expect(res.body.details).toEqual([{ field: "question", message }]);
  });

  it("accepts exactly 200 characters", async () => {
    const app = setup();
    const id = await newMatch();
    expect((await ask(app, id, { question: `${"x".repeat(199)}?` })).status).toBe(200);
  });

  it("answers 404 for an unknown match", async () => {
    expect((await ask(setup(), "no-such-match", { question: "score" })).status).toBe(404);
  });

  it("limits each asker, by IP when signed out and by account when signed in", async () => {
    const app = setup(2);
    const id = await newMatch();
    for (let i = 0; i < 2; i++) expect((await ask(app, id, { question: "score" })).status).toBe(200);
    const limited = await ask(app, id, { question: "score" });
    expect(limited.status).toBe(429);
    expect(limited.body).toEqual({ error: "Slow down. You can ask 2 questions a minute.", retryAfter: expect.any(Number) });
    expect(limited.headers["retry-after"]).toBe(String(limited.body.retryAfter));

    // Same IP, but signed in: the fan has an allowance of their own.
    const signup = await request(app)
      .post("/api/auth/signup")
      .send({ email: `${crypto.randomUUID()}@example.com`, password: "password123", name: "Asha" });
    expect((await ask(app, id, { question: "score" }, signup.body.token)).status).toBe(200);
  });

  it("does not count a bad request against the limit", async () => {
    const app = setup(1);
    const id = await newMatch();
    expect((await ask(app, id, {})).status).toBe(400);
    expect((await ask(app, id, { question: "score" })).status).toBe(200);
  });
});
