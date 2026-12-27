import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { closeDb, pool } from "../src/db.js";
import { ensureMatch } from "../src/matches/repo.js";
import { subscriptionsOf } from "../src/push/repo.js";

afterAll(() => closeDb());

const HOSTS = ["fcm.googleapis.com", "*.push.services.mozilla.com"];
const on = createApp({ push: { publicKey: "BPublicKeyForTests", allowedHosts: HOSTS } });
const off = createApp({ push: { publicKey: null, allowedHosts: HOSTS } });

async function newMatch() {
  const id = `push-${crypto.randomUUID()}`;
  await ensureMatch({ id, title: "Push test", teamA: "IND", teamB: "AUS", oversPerInnings: 5 });
  return id;
}

async function fan() {
  const res = await request(on)
    .post("/api/auth/signup")
    .send({ email: `${crypto.randomUUID()}@example.com`, password: "password123", name: "Asha" });
  return { token: res.body.token as string, id: res.body.user.id as string };
}

const subscription = (endpoint = `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`) => ({
  endpoint,
  expirationTime: null,
  keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
});

const subscribe = (app: typeof on, matchId: string, token: string | null, body: unknown) => {
  const req = request(app).post(`/api/matches/${matchId}/push`).send(body as object);
  return token ? req.set("Authorization", `Bearer ${token}`) : req;
};

describe("GET /api/push/key", () => {
  it("gives the public key, or 404 when alerts are off", async () => {
    expect((await request(on).get("/api/push/key")).body).toEqual({ publicKey: "BPublicKeyForTests" });
    const res = await request(off).get("/api/push/key");
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Wicket alerts are off on this server");
  });
});

describe("POST /api/matches/:id/push", () => {
  it("saves the browser's subscription for a signed-in fan, once", async () => {
    const matchId = await newMatch();
    const { token, id } = await fan();
    const sub = subscription();
    const first = await subscribe(on, matchId, token, { subscription: sub });
    expect(first.status).toBe(201);
    expect(first.body).toEqual({ subscribed: true });
    const again = await subscribe(on, matchId, token, { subscription: sub });
    expect(again.status).toBe(200);
    const rows = await subscriptionsOf(matchId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user_id: id, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth });
  });

  it("moves a browser to the fan now signed in on it", async () => {
    const matchId = await newMatch();
    const a = await fan();
    const b = await fan();
    const sub = subscription();
    await subscribe(on, matchId, a.token, { subscription: sub });
    await subscribe(on, matchId, b.token, { subscription: sub });
    const rows = await subscriptionsOf(matchId);
    expect(rows.map((r) => r.user_id)).toEqual([b.id]);
  });

  it("needs a signed-in fan", async () => {
    const matchId = await newMatch();
    expect((await subscribe(on, matchId, null, { subscription: subscription() })).status).toBe(401);
  });

  it.each([
    [{}, "Missing subscription"],
    [{ subscription: { endpoint: "https://fcm.googleapis.com/x" } }, "Missing keys"],
    [{ subscription: { ...subscription(), endpoint: "https://internal.example.com/hook" } }, "Use a browser's push service"],
    [{ subscription: { ...subscription(), endpoint: "http://fcm.googleapis.com/x" } }, "Use a browser's push service"],
    [{ subscription: { ...subscription(), keys: { p256dh: "not base64!", auth: "a" } } }, "Invalid key"],
  ])("rejects a bad subscription %#", async (body, message) => {
    const matchId = await newMatch();
    const { token } = await fan();
    const res = await subscribe(on, matchId, token, body);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(message);
    expect(await subscriptionsOf(matchId)).toEqual([]);
  });

  it("404s for an unknown match, and when alerts are off", async () => {
    const { token } = await fan();
    expect((await subscribe(on, "no-such-match", token, { subscription: subscription() })).status).toBe(404);
    const matchId = await newMatch();
    const res = await subscribe(off, matchId, token, { subscription: subscription() });
    expect(res.status).toBe(404);
    expect(await subscriptionsOf(matchId)).toEqual([]);
  });
});

describe("turning alerts off", () => {
  it("DELETE /api/matches/:id/push removes only this fan's browser for this match", async () => {
    const [m1, m2] = [await newMatch(), await newMatch()];
    const a = await fan();
    const b = await fan();
    const mine = subscription();
    const theirs = subscription();
    await subscribe(on, m1, a.token, { subscription: mine });
    await subscribe(on, m2, a.token, { subscription: mine });
    await subscribe(on, m1, b.token, { subscription: theirs });

    // Another fan cannot remove it.
    await request(on).delete(`/api/matches/${m1}/push`).set("Authorization", `Bearer ${b.token}`).send({ endpoint: mine.endpoint }).expect(204);
    expect((await subscriptionsOf(m1)).map((r) => r.endpoint).sort()).toEqual([mine.endpoint, theirs.endpoint].sort());

    await request(on).delete(`/api/matches/${m1}/push`).set("Authorization", `Bearer ${a.token}`).send({ endpoint: mine.endpoint }).expect(204);
    expect((await subscriptionsOf(m1)).map((r) => r.endpoint)).toEqual([theirs.endpoint]);
    expect(await subscriptionsOf(m2)).toHaveLength(1);
  });

  it("DELETE /api/push removes this browser from every match (on log out)", async () => {
    const [m1, m2] = [await newMatch(), await newMatch()];
    const a = await fan();
    const mine = subscription();
    await subscribe(on, m1, a.token, { subscription: mine });
    await subscribe(on, m2, a.token, { subscription: mine });
    await request(on).delete("/api/push").set("Authorization", `Bearer ${a.token}`).send({ endpoint: mine.endpoint }).expect(204);
    expect(await subscriptionsOf(m1)).toEqual([]);
    expect(await subscriptionsOf(m2)).toEqual([]);
  });

  it("needs a signed-in fan and an endpoint, and works while alerts are off", async () => {
    const matchId = await newMatch();
    const { token } = await fan();
    expect((await request(on).delete(`/api/matches/${matchId}/push`).send({ endpoint: "https://fcm.googleapis.com/x" })).status).toBe(401);
    expect((await request(on).delete("/api/push").set("Authorization", `Bearer ${token}`).send({})).status).toBe(400);
    expect((await request(off).delete(`/api/matches/${matchId}/push`).set("Authorization", `Bearer ${token}`).send({ endpoint: "https://fcm.googleapis.com/x" })).status).toBe(204);
  });

  it("a deleted user's subscriptions go with them", async () => {
    const matchId = await newMatch();
    const { token, id } = await fan();
    await subscribe(on, matchId, token, { subscription: subscription() });
    await pool.query("DELETE FROM users WHERE id = $1", [id]);
    expect(await subscriptionsOf(matchId)).toEqual([]);
  });
});
