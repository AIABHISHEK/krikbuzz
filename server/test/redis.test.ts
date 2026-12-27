import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { createApp } from "../src/app.js";
import { insertNextBall, toBallMessage, type BallMessage } from "../src/balls/repo.js";
import { closeDb } from "../src/db.js";
import { ensureMatch } from "../src/matches/repo.js";
import { attachHub, type Hub } from "../src/realtime/hub.js";
import { redisTransport, type Transport } from "../src/realtime/transport.js";
import { connectRedis, type RedisLink } from "../src/redis/connection.js";
import { RedisRateLimiter } from "../src/redis/rateLimit.js";
import { RedisRelay } from "../src/redis/relay.js";
import type { SimulatorNotice } from "../src/simulator/control.js";
import { wireSimulator } from "../src/simulator/endpoint.js";
import { seededRng } from "../src/simulator/rng.js";
import { MatchSimulator } from "../src/simulator/simulator.js";
import { DEMO_TEAMS } from "../src/simulator/teams.js";
import { innings } from "./scoring/factory.js";

// Each test file run gets its own prefix, so runs (and the dev app) never hear each other.
const prefix = `test-${crypto.randomUUID().slice(0, 8)}`;
const links: RedisLink[] = [];
async function link(): Promise<RedisLink> {
  const l = await connectRedis(process.env.TEST_REDIS_URL!, prefix);
  links.push(l);
  return l;
}
afterAll(async () => {
  await Promise.all(links.map((l) => l.close()));
  await closeDb();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Waits for a condition, failing after timeoutMs. */
async function until(check: () => boolean, timeoutMs = 2000) {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) throw new Error("Timed out");
    await sleep(10);
  }
}

describe("RedisRelay", () => {
  it("delivers a message once on every server, including the one that sent it", async () => {
    const [a, b] = [await link(), await link()];
    const relayA = new RedisRelay<{ matchId: string; n: number }>(a, "relaytest", (m) => m.matchId);
    const relayB = new RedisRelay<{ matchId: string; n: number }>(b, "relaytest", (m) => m.matchId);
    await Promise.all([relayA.listening(), relayB.listening()]);
    const onA: number[] = [];
    const onB: number[] = [];
    const otherMatch: number[] = [];
    relayA.subscribe("m1", (m) => onA.push(m.n));
    relayB.subscribe("m1", (m) => onB.push(m.n));
    relayB.subscribe("m2", (m) => otherMatch.push(m.n));

    relayA.publish({ matchId: "m1", n: 1 });
    expect(onA).toEqual([1]); // at once, without waiting for Redis
    relayB.publish({ matchId: "m1", n: 2 });
    await until(() => onA.length === 2 && onB.length === 2);
    await sleep(100);
    expect(onA).toEqual([1, 2]);
    expect(onB).toEqual([2, 1]);
    expect(otherMatch).toEqual([]);
  });
});

interface Instance {
  server: Server;
  hub: Hub;
  transport: Transport;
  url: (q: string) => string;
}

async function instance(): Promise<Instance> {
  const transport = redisTransport(await link(), {
    chat: { rateLimit: 5, rateWindowMs: 10_000 },
    ask: { rateLimit: 5, rateWindowMs: 60_000 },
  });
  await transport.ready;
  const server = createServer(createApp({ chat: { bus: transport.chatBus, limiter: transport.chatLimiter } }));
  const hub = attachHub(server, transport.bus, {
    heartbeatMs: 30_000,
    chatBus: transport.chatBus,
    commentaryBus: transport.commentaryBus,
    simulatorBus: transport.simulatorBus,
    summaryBus: transport.summaryBus,
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  return { server, hub, transport, url: (q) => `ws://localhost:${port}/ws?${q}` };
}

async function stop(i: Instance) {
  await i.hub.close();
  await new Promise((resolve) => i.server.close(resolve));
}

function listen(url: string): Promise<{ messages: Record<string, unknown>[]; ws: WebSocket }> {
  const ws = new WebSocket(url);
  const messages: Record<string, unknown>[] = [];
  ws.on("message", (data) => messages.push(JSON.parse(String(data))));
  return new Promise((resolve, reject) => {
    ws.once("open", () => resolve({ messages, ws }));
    ws.once("error", reject);
  });
}

async function newMatch() {
  const id = `redis-${crypto.randomUUID()}`;
  await ensureMatch({ id, title: "Redis test", teamA: "IND", teamB: "AUS", oversPerInnings: 5 });
  return id;
}

describe("two servers sharing Redis", () => {
  it("sends a ball, chat, commentary, a notice and a summary made on one server to fans on both, once each", async () => {
    const [a, b] = [await instance(), await instance()];
    try {
      const id = await newMatch();
      const flags = "chat=1&commentary=1&simulator=1&summary=1";
      const onA = await listen(a.url(`matchId=${id}&${flags}`));
      const onB = await listen(b.url(`matchId=${id}&${flags}`));
      await sleep(50);

      const { add } = innings(1);
      const balls: BallMessage[] = [];
      for (let i = 0; i < 3; i++) {
        const { seq: _seq, ...ball } = add({ runs_bat: i });
        balls.push(toBallMessage(await insertNextBall(id, 1, ball)));
      }
      for (const ball of balls) a.transport.bus.publish(ball);
      const chat = { type: "chat" as const, id: 1, matchId: id, userId: "u1", name: "Meera", text: "Go Hawks", createdAt: new Date().toISOString() };
      b.transport.chatBus.publish(chat);
      const line = { type: "commentary" as const, matchId: id, seq: balls[0]!.seq, text: "Dot ball.", source: "template" as const, createdAt: new Date().toISOString() };
      a.transport.commentaryBus.publish(line);
      const notice: SimulatorNotice = { type: "simulator", matchId: id, paused: true, resumesAt: null, intervalMs: 2000 };
      a.transport.simulatorBus.publish(notice);
      const summary = {
        type: "summary" as const, matchId: id, game: 1, innings: 1 as const, summary: "IND made 3/0.",
        highlights: ["One.", "Two.", "Three."] as [string, string, string], source: "template" as const, createdAt: new Date().toISOString(),
      };
      a.transport.summaryBus.publish(summary);

      await until(() => onA.messages.length >= 7 && onB.messages.length >= 7);
      await sleep(150);
      for (const fan of [onA, onB]) {
        const ballsGot = fan.messages.filter((m) => m.type === "ball").map((m) => m.seq);
        expect(ballsGot).toEqual(balls.map((b) => b.seq));
        expect(fan.messages.filter((m) => m.type === "chat")).toEqual([chat]);
        expect(fan.messages.filter((m) => m.type === "commentary")).toEqual([line]);
        expect(fan.messages.filter((m) => m.type === "simulator")).toEqual([notice]);
        expect(fan.messages.filter((m) => m.type === "summary")).toEqual([summary]);
      }
      onA.ws.close();
      onB.ws.close();
    } finally {
      await Promise.all([stop(a), stop(b)]);
    }
  });

  it("a fan on the other server still gets a ball whose Redis message never came (filled from Postgres)", async () => {
    const [a, b] = [await instance(), await instance()];
    try {
      const id = await newMatch();
      const onB = await listen(b.url(`matchId=${id}`));
      await sleep(50);
      const { add } = innings(1);
      const stored: BallMessage[] = [];
      for (let i = 0; i < 3; i++) {
        const { seq: _seq, ...ball } = add();
        stored.push(toBallMessage(await insertNextBall(id, 1, ball)));
      }
      // The first two never reach Redis; the third does, and B fills the gap itself.
      a.transport.bus.publish(stored[2]!);
      await until(() => onB.messages.length >= 3);
      expect(onB.messages.map((m) => m.seq)).toEqual(stored.map((b) => b.seq));
      onB.ws.close();
    } finally {
      await Promise.all([stop(a), stop(b)]);
    }
  });
});

describe("RedisRateLimiter", () => {
  it("holds one limit across servers", async () => {
    let now = 1_000_000;
    const key = `fan-${crypto.randomUUID()}`;
    const onA = new RedisRateLimiter(await link(), "chat", 2, 10_000, () => now);
    const onB = new RedisRateLimiter(await link(), "chat", 2, 10_000, () => now);
    expect((await onA.hit(key)).allowed).toBe(true);
    now += 1000;
    expect((await onB.hit(key)).allowed).toBe(true);
    now += 1000;
    expect(await onA.hit(key)).toEqual({ allowed: false, retryAfterMs: 8000 });
    expect((await onB.hit(key)).allowed).toBe(false);
    // Another limit or another fan is counted on its own.
    expect((await new RedisRateLimiter(onA["link"], "ask", 2, 10_000, () => now).hit(key)).allowed).toBe(true);
    expect((await onB.hit(`${key}-2`)).allowed).toBe(true);
    // Once the first hit leaves the window, one more is allowed.
    now += 8000;
    expect((await onB.hit(key)).allowed).toBe(true);
    expect((await onA.hit(key)).allowed).toBe(false);
  });

  it("lets requests through when Redis can't be reached", async () => {
    const l = await connectRedis(process.env.TEST_REDIS_URL!, prefix);
    await l.close();
    const limiter = new RedisRateLimiter(l, "chat", 1, 10_000);
    expect(await limiter.hit("x")).toEqual({ allowed: true, retryAfterMs: 0 });
    expect(await limiter.hit("x")).toEqual({ allowed: true, retryAfterMs: 0 });
  });
});

describe("admin commands across servers", () => {
  function sim(matchId: string, seed: number) {
    return new MatchSimulator({
      matchId,
      title: "Redis sim",
      teams: DEMO_TEAMS,
      oversPerInnings: 5,
      intervalMs: 30,
      gapBetweenGamesMs: 30,
      lockRetryMs: 50,
      rng: seededRng(seed),
    });
  }

  it("a command on the server that is not leading is applied by the leader, and fans everywhere see the pause", async () => {
    const matchId = `redis-sim-${crypto.randomUUID()}`;
    const [la, lb] = [await link(), await link()];
    const [ta, tb] = [redisTransport(la), redisTransport(lb)];
    const [simA, simB] = [sim(matchId, 1), sim(matchId, 2)];
    const wa = wireSimulator(simA, { autoResumeMs: 60_000, simulatorBus: ta.simulatorBus, link: la });
    const wb = wireSimulator(simB, { autoResumeMs: 60_000, simulatorBus: tb.simulatorBus, link: lb });
    await Promise.all([ta.ready, tb.ready, wa.ready, wb.ready]);
    const noticesOnB: SimulatorNotice[] = [];
    tb.simulatorBus.subscribe(matchId, (n) => noticesOnB.push(n));
    try {
      expect(await simA.start()).toBe(true);
      expect(await simB.start()).toBe(false);
      await until(() => noticesOnB.length === 1); // A took the lead and said it is playing
      expect(noticesOnB[0]).toMatchObject({ paused: false });

      const endpointB = wb.controlFor(matchId)!;
      expect(await endpointB.status()).toMatchObject({ leader: true, paused: false });
      const paused = await endpointB.apply({ action: "pause" });
      expect(paused).toMatchObject({ leader: true, paused: true });
      expect(simA.status.running).toBe(false);
      await until(() => noticesOnB.length === 2);
      expect(noticesOnB[1]).toMatchObject({ paused: true });
      // A fan connecting to B now is told about the pause, from Redis.
      expect(await wb.noticeFor(matchId)).toMatchObject({ paused: true });

      await expect(endpointB.apply({ action: "speed", intervalMs: 500 })).resolves.toMatchObject({ intervalMs: 500 });
      await expect(endpointB.apply({ action: "resume" })).resolves.toMatchObject({ paused: false });
      expect(simA.status.running).toBe(true);
    } finally {
      wa.control.close();
      wb.control.close();
      await simB.stop();
      await simA.stop();
    }
  });

  it("answers 503 when no server is leading", async () => {
    const matchId = `redis-sim-${crypto.randomUUID()}`;
    const l = await link();
    const t = redisTransport(l);
    const w = wireSimulator(sim(matchId, 3), { autoResumeMs: 60_000, simulatorBus: t.simulatorBus, link: l, remoteTimeoutMs: 200 });
    await Promise.all([t.ready, w.ready]);
    const started = Date.now();
    await expect(w.controlFor(matchId)!.apply({ action: "pause" })).rejects.toMatchObject({ status: 503 });
    expect(Date.now() - started).toBeLessThan(1000);
    // Status still answers, from this server: not leading.
    expect(await w.controlFor(matchId)!.status()).toMatchObject({ leader: false });
  });
});
