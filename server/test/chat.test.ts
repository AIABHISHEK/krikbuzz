import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { Moderator } from "../src/chat/moderation.js";
import { MemoryRateLimiter } from "../src/chat/rateLimit.js";
import type { ChatMessage } from "../src/chat/repo.js";
import { closeDb, pool } from "../src/db.js";
import { ensureMatch } from "../src/matches/repo.js";
import { InMemoryChatBus } from "../src/realtime/chatBus.js";

afterAll(() => closeDb());

/** Blocks any message containing "BLOCKED"; everything else passes. No network. */
const fakeModerator: Moderator = {
  check: async (text) =>
    text.includes("BLOCKED") ? { allowed: false, by: "ai", category: "abuse" } : { allowed: true, by: "ai", category: "none" },
};

function setup() {
  const bus = new InMemoryChatBus();
  const app = createApp({ chat: { moderator: fakeModerator, bus, limiter: new MemoryRateLimiter(5, 10_000) } });
  return { app, bus };
}

async function newMatch() {
  const id = `chat-${crypto.randomUUID()}`;
  await ensureMatch({ id, title: "Chat test", teamA: "IND", teamB: "AUS", oversPerInnings: 5 });
  return id;
}

async function fan(app: ReturnType<typeof setup>["app"], name = "Asha") {
  const res = await request(app)
    .post("/api/auth/signup")
    .send({ email: `${crypto.randomUUID()}@example.com`, password: "password123", name });
  return { token: res.body.token as string, id: res.body.user.id as string };
}

const say = (app: ReturnType<typeof setup>["app"], matchId: string, token: string | null, body: unknown) => {
  const req = request(app).post(`/api/matches/${matchId}/chat`).send(body as object);
  return token ? req.set("Authorization", `Bearer ${token}`) : req;
};

async function storedTexts(matchId: string) {
  const { rows } = await pool.query<{ text: string }>("SELECT text FROM chat_messages WHERE match_id = $1 ORDER BY id", [matchId]);
  return rows.map((r) => r.text);
}

describe("POST /api/matches/:id/chat", () => {
  it("needs a signed-in fan", async () => {
    const { app } = setup();
    const id = await newMatch();
    expect((await say(app, id, null, { text: "hi" })).status).toBe(401);
  });

  it.each([[{}], [{ text: "" }], [{ text: "   \n\t " }], [{ text: 42 }], [{ text: "x".repeat(501) }]])(
    "rejects %o with 400",
    async (body) => {
      const { app } = setup();
      const id = await newMatch();
      const { token } = await fan(app);
      const res = await say(app, id, token, body);
      expect(res.status).toBe(400);
      expect(res.body.details[0].field).toBe("text");
    },
  );

  it("returns 404 for an unknown match", async () => {
    const { app } = setup();
    const { token } = await fan(app);
    expect((await say(app, "no-such-match", token, { text: "hi" })).status).toBe(404);
  });

  it("stores the message, tidies whitespace, and publishes it", async () => {
    const { app, bus } = setup();
    const id = await newMatch();
    const { token, id: userId } = await fan(app, "Asha");
    const heard: ChatMessage[] = [];
    bus.subscribe(id, (m) => heard.push(m));

    const res = await say(app, id, token, { text: "  What a\n\n shot!\u0007 " });
    expect(res.status).toBe(201);
    expect(res.body.message).toMatchObject({ type: "chat", matchId: id, userId, name: "Asha", text: "What a shot!" });
    expect(heard).toEqual([res.body.message]);
    expect(await storedTexts(id)).toEqual(["What a shot!"]);
  });

  it("accepts exactly 500 characters", async () => {
    const { app } = setup();
    const id = await newMatch();
    const { token } = await fan(app);
    expect((await say(app, id, token, { text: "x".repeat(500) })).status).toBe(201);
  });

  it("blocks abuse with 422, without storing or publishing it", async () => {
    const { app, bus } = setup();
    const id = await newMatch();
    const { token } = await fan(app);
    const heard = vi.fn();
    bus.subscribe(id, heard);
    const res = await say(app, id, token, { text: "BLOCKED words" });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: "Not posted. This message breaks the chat rules.", category: "abuse" });
    expect(await storedTexts(id)).toEqual([]);
    expect(heard).not.toHaveBeenCalled();
  });

  it("allows 5 messages per 10 seconds, then 429 with Retry-After; blocked ones count", async () => {
    const { app } = setup();
    const id = await newMatch();
    const a = await fan(app);
    const b = await fan(app);
    expect((await say(app, id, a.token, { text: "BLOCKED 1" })).status).toBe(422);
    for (let i = 2; i <= 5; i++) expect((await say(app, id, a.token, { text: `msg ${i}` })).status).toBe(201);

    const sixth = await say(app, id, a.token, { text: "msg 6" });
    expect(sixth.status).toBe(429);
    expect(sixth.body.error).toBe("Slow down. You can send 5 messages every 10 seconds.");
    expect(sixth.body.retryAfter).toBeGreaterThanOrEqual(9);
    expect(sixth.headers["retry-after"]).toBe(String(sixth.body.retryAfter));
    // Another fan is not affected.
    expect((await say(app, id, b.token, { text: "hello" })).status).toBe(201);
  });

  it("does not ask the moderator once the fan is over the limit", async () => {
    const check = vi.fn(fakeModerator.check);
    const app = createApp({ chat: { moderator: { check }, limiter: new MemoryRateLimiter(1, 10_000) } });
    const id = await newMatch();
    const { token } = await fan(app);
    await say(app, id, token, { text: "one" });
    expect((await say(app, id, token, { text: "two" })).status).toBe(429);
    expect(check).toHaveBeenCalledTimes(1);
  });
});

describe("GET /api/matches/:id/chat", () => {
  it("returns the latest messages oldest first, or the ones after an id; public", async () => {
    const { app } = setup();
    const id = await newMatch();
    const { token } = await fan(app);
    const ids: number[] = [];
    for (const text of ["one", "two", "three"]) ids.push((await say(app, id, token, { text })).body.message.id);

    const latest = await request(app).get(`/api/matches/${id}/chat?limit=2`);
    expect(latest.status).toBe(200);
    expect(latest.body.messages.map((m: ChatMessage) => m.text)).toEqual(["two", "three"]);

    const after = await request(app).get(`/api/matches/${id}/chat?after=${ids[0]}`);
    expect(after.body.messages.map((m: ChatMessage) => m.text)).toEqual(["two", "three"]);
  });

  it("returns 404 for an unknown match and 400 for a bad query", async () => {
    const { app } = setup();
    expect((await request(app).get("/api/matches/no-such-match/chat")).status).toBe(404);
    const id = await newMatch();
    expect((await request(app).get(`/api/matches/${id}/chat?limit=51`)).status).toBe(400);
  });
});
