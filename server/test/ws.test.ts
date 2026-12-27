import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { createApp } from "../src/app.js";
import { insertNextBall, toBallMessage, type BallMessage } from "../src/balls/repo.js";
import { closeDb } from "../src/db.js";
import { ensureMatch } from "../src/matches/repo.js";
import { InMemoryBallBus, type BallListener } from "../src/realtime/bus.js";
import { InMemoryChatBus } from "../src/realtime/chatBus.js";
import { InMemoryCommentaryBus } from "../src/realtime/commentaryBus.js";
import { InMemorySimulatorBus } from "../src/realtime/simulatorBus.js";
import { InMemorySummaryBus } from "../src/realtime/summaryBus.js";
import type { SimulatorNotice } from "../src/simulator/control.js";
import { insertCommentary } from "../src/commentary/repo.js";
import request from "supertest";
import { attachHub, type Hub } from "../src/realtime/hub.js";
import type { Ball } from "../src/scoring/types.js";
import { innings } from "./scoring/factory.js";

afterAll(() => closeDb());

interface TestServer {
  server: Server;
  hub: Hub;
  bus: InMemoryBallBus;
  url: (query: string) => string;
}

async function startServer(bus = new InMemoryBallBus(), heartbeatMs = 30_000): Promise<TestServer> {
  const server = createServer(createApp());
  const hub = attachHub(server, bus, { heartbeatMs });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  return { server, hub, bus, url: (query) => `ws://localhost:${port}/ws?${query}` };
}

async function stopServer({ server, hub }: TestServer) {
  await hub.close();
  await new Promise((resolve) => server.close(resolve));
}

async function newMatch() {
  const id = `ws-${crypto.randomUUID()}`;
  await ensureMatch({ id, title: "WS test", teamA: "IND", teamB: "AUS", oversPerInnings: 5 });
  return id;
}

/** An endless supply of plain dot balls in one innings. */
function ballMaker() {
  const { add } = innings(1);
  return (): Omit<Ball, "seq"> => {
    const { seq: _seq, ...ball } = add();
    return ball;
  };
}

/** Commits balls like the simulator does and returns them as client messages. */
async function commitBalls(matchId: string, count: number, make = ballMaker()) {
  const out: BallMessage[] = [];
  for (let i = 0; i < count; i++) out.push(toBallMessage(await insertNextBall(matchId, 1, make())));
  return out;
}

interface TestClient {
  ws: WebSocket;
  messages: Record<string, unknown>[];
  /** Resolves once at least `count` messages have arrived. */
  waitFor: (count: number, timeoutMs?: number) => Promise<Record<string, unknown>[]>;
  seqs: () => number[];
}

function connect(url: string, options: { autoPong?: boolean } = {}): Promise<TestClient> {
  const ws = new WebSocket(url, options);
  const messages: Record<string, unknown>[] = [];
  const waiters: { count: number; resolve: () => void }[] = [];
  ws.on("message", (data) => {
    messages.push(JSON.parse(data.toString()));
    for (const w of waiters) if (messages.length >= w.count) w.resolve();
  });
  const client: TestClient = {
    ws,
    messages,
    seqs: () => messages.map((m) => m.seq as number),
    waitFor: (count, timeoutMs = 2000) =>
      new Promise((resolve, reject) => {
        if (messages.length >= count) return resolve(messages);
        const timer = setTimeout(
          () => reject(new Error(`Got ${messages.length} of ${count} messages`)),
          timeoutMs,
        );
        waiters.push({
          count,
          resolve: () => {
            clearTimeout(timer);
            resolve(messages);
          },
        });
      }),
  };
  return new Promise((resolve, reject) => {
    ws.once("open", () => resolve(client));
    ws.once("unexpected-response", (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.once("error", reject);
  });
}

function close(client: TestClient) {
  return new Promise<void>((resolve) => {
    if (client.ws.readyState === WebSocket.CLOSED) return resolve();
    client.ws.once("close", () => resolve());
    client.ws.close();
  });
}

/** Status code of a refused upgrade. */
function upgradeStatus(url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once("unexpected-response", (_req, res) => {
      let body = "";
      res.on("data", (chunk: Buffer) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    ws.once("open", () => reject(new Error("upgrade was accepted")));
    ws.once("error", () => {});
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("WebSocket /ws", () => {
  let srv: TestServer;
  beforeAll(async () => {
    srv = await startServer();
  });
  afterAll(() => stopServer(srv));

  it("replays stored balls after since, then sends live balls", async () => {
    const id = await newMatch();
    const make = ballMaker();
    await commitBalls(id, 3, make);

    const client = await connect(srv.url(`matchId=${id}&since=0`));
    await client.waitFor(3);

    const [live] = await commitBalls(id, 1, make);
    srv.bus.publish(live!);
    await client.waitFor(4);

    expect(client.seqs()).toEqual([1, 2, 3, 4]);
    for (const message of client.messages) {
      expect(message.type).toBe("ball");
      expect(Number.isInteger(message.seq)).toBe(true);
    }
    await close(client);
  });

  it("sends only live balls when since is left out", async () => {
    const id = await newMatch();
    const make = ballMaker();
    await commitBalls(id, 3, make);

    const client = await connect(srv.url(`matchId=${id}`));
    const [live] = await commitBalls(id, 1, make);
    srv.bus.publish(live!);
    await client.waitFor(1);
    await sleep(50);

    expect(client.seqs()).toEqual([4]);
    await close(client);
  });

  it("replays only what was missed after a reconnect with the last seq", async () => {
    const id = await newMatch();
    const make = ballMaker();
    await commitBalls(id, 2, make);

    const first = await connect(srv.url(`matchId=${id}&since=0`));
    await first.waitFor(2);
    const lastSeen = first.seqs().at(-1)!;
    await close(first);

    // Bowled while the client was away.
    for (const ball of await commitBalls(id, 3, make)) srv.bus.publish(ball);

    const second = await connect(srv.url(`matchId=${id}&since=${lastSeen}`));
    await second.waitFor(3);
    await sleep(50);
    expect([...first.seqs(), ...second.seqs()]).toEqual([1, 2, 3, 4, 5]);
    await close(second);
  });

  it("fills a gap from the database when a live ball skips ahead", async () => {
    const id = await newMatch();
    const make = ballMaker();
    await commitBalls(id, 2, make);

    const client = await connect(srv.url(`matchId=${id}&since=0`));
    await client.waitFor(2);

    // Balls 3 and 4 are committed, but only 4 reaches the bus.
    const [, fourth] = await commitBalls(id, 2, make);
    srv.bus.publish(fourth!);
    await client.waitFor(4);
    await sleep(50);

    expect(client.seqs()).toEqual([1, 2, 3, 4]);
    await close(client);
  });

  it("refuses an unknown match with 404", async () => {
    const res = await upgradeStatus(srv.url("matchId=no-such-match"));
    expect(res.status).toBe(404);
    expect(JSON.parse(res.body)).toEqual({ error: "Match not found" });
  });

  it.each(["since=0", "matchId=demo&since=-1", "matchId=demo&since=abc"])("refuses %s with 400", async (query) => {
    const res = await upgradeStatus(srv.url(query));
    expect(res.status).toBe(400);
    expect(JSON.parse(res.body).error).toBe("Invalid query parameters");
  });

  it("refuses other paths with 404", async () => {
    const res = await upgradeStatus(srv.url("matchId=demo").replace("/ws?", "/other?"));
    expect(res.status).toBe(404);
  });

  it("delivers every ball to 50 clients within 1 second", async () => {
    const id = await newMatch();
    const make = ballMaker();
    const clients = await Promise.all(Array.from({ length: 50 }, () => connect(srv.url(`matchId=${id}`))));

    for (let n = 1; n <= 5; n++) {
      const [ball] = await commitBalls(id, 1, make);
      const publishedAt = Date.now();
      srv.bus.publish(ball!);
      await Promise.all(clients.map((c) => c.waitFor(n, 1000)));
      expect(Date.now() - publishedAt).toBeLessThan(1000);
    }
    for (const c of clients) expect(c.seqs()).toEqual([1, 2, 3, 4, 5]);
    await Promise.all(clients.map(close));
  });
});

describe("WebSocket replay racing live balls", () => {
  it("sends a ball that arrives live during the replay exactly once", async () => {
    const id = await newMatch();
    const stored = await commitBalls(id, 3);

    // A bus that hands the subscriber balls 2 and 3 the moment it subscribes, i.e.
    // while the replay of 1..3 from the database is still running.
    class RacingBus extends InMemoryBallBus {
      override subscribe(matchId: string, listener: BallListener) {
        const unsubscribe = super.subscribe(matchId, listener);
        listener(stored[1]!);
        listener(stored[2]!);
        return unsubscribe;
      }
    }
    const srv = await startServer(new RacingBus());
    const client = await connect(srv.url(`matchId=${id}&since=0`));
    await client.waitFor(3);

    const [fourth] = await commitBalls(id, 1, ballMaker());
    // Published twice, as a duplicate delivery from the bus would be.
    srv.bus.publish({ ...stored[2]! });
    srv.bus.publish(fourth!);
    srv.bus.publish(fourth!);
    await client.waitFor(4);
    await sleep(50);

    expect(client.seqs()).toEqual([1, 2, 3, 4]);
    await close(client);
    await stopServer(srv);
  });
});

describe("WebSocket heartbeat", () => {
  it("drops a client that stops answering pings and keeps one that answers", async () => {
    const srv = await startServer(new InMemoryBallBus(), 50);
    const id = await newMatch();
    const healthy = await connect(srv.url(`matchId=${id}`));
    const dead = await connect(srv.url(`matchId=${id}`), { autoPong: false });

    const closed = new Promise<void>((resolve) => dead.ws.once("close", () => resolve()));
    await closed;
    await sleep(100);

    expect(healthy.ws.readyState).toBe(WebSocket.OPEN);
    expect(srv.hub.clientCount()).toBe(1);
    await close(healthy);
    await stopServer(srv);
  });

  it("closes clients with 1001 when the hub shuts down", async () => {
    const srv = await startServer();
    const id = await newMatch();
    const client = await connect(srv.url(`matchId=${id}`));
    const code = new Promise<number>((resolve) => client.ws.once("close", (c) => resolve(c)));
    await stopServer(srv);
    expect(await code).toBe(1001);
  });
});

describe("WebSocket chat", () => {
  it("sends chat only to clients that ask with chat=1; plain clients still get balls only", async () => {
    const bus = new InMemoryBallBus();
    const chatBus = new InMemoryChatBus();
    const app = createApp({ chat: { bus: chatBus, moderator: { check: async () => ({ allowed: true, by: "ai", category: "none" }) } } });
    const server = createServer(app);
    const hub = attachHub(server, bus, { heartbeatMs: 30_000, chatBus });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    const url = (q: string) => `ws://localhost:${port}/ws?${q}`;
    try {
      const id = await newMatch();
      const chatty = await connect(url(`matchId=${id}&chat=1`));
      const plain = await connect(url(`matchId=${id}`));
      await sleep(50);

      const signup = await request(server)
        .post("/api/auth/signup")
        .send({ email: `${crypto.randomUUID()}@example.com`, password: "password123", name: "Asha" });
      const posted = await request(server)
        .post(`/api/matches/${id}/chat`)
        .set("Authorization", `Bearer ${signup.body.token}`)
        .send({ text: "Six!" });
      expect(posted.status).toBe(201);
      for (const ball of await commitBalls(id, 1)) bus.publish(ball);

      const got = await chatty.waitFor(2);
      expect(got.map((m) => m.type).sort()).toEqual(["ball", "chat"]);
      expect(got.find((m) => m.type === "chat")).toEqual(posted.body.message);
      await plain.waitFor(1);
      await sleep(50);
      expect(plain.messages.map((m) => m.type)).toEqual(["ball"]);
      await Promise.all([close(chatty), close(plain)]);
    } finally {
      await hub.close();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("refuses chat=yes with 400", async () => {
    const srv = await startServer();
    try {
      const id = await newMatch();
      expect((await upgradeStatus(srv.url(`matchId=${id}&chat=yes`))).status).toBe(400);
    } finally {
      await stopServer(srv);
    }
  });
});

describe("WebSocket commentary", () => {
  it("sends commentary only to clients that ask with commentary=1", async () => {
    const bus = new InMemoryBallBus();
    const commentaryBus = new InMemoryCommentaryBus();
    const server = createServer(createApp());
    const hub = attachHub(server, bus, { heartbeatMs: 30_000, commentaryBus });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    const url = (q: string) => `ws://localhost:${port}/ws?${q}`;
    try {
      const id = await newMatch();
      const wants = await connect(url(`matchId=${id}&commentary=1`));
      const chatOnly = await connect(url(`matchId=${id}&chat=1`));
      const plain = await connect(url(`matchId=${id}`));
      await sleep(50);

      const [ball] = await commitBalls(id, 1);
      bus.publish(ball!);
      const line = await insertCommentary(id, ball!.seq, "Dot ball.", "template");
      commentaryBus.publish(line!);

      const got = await wants.waitFor(2);
      expect(got.map((m) => m.type)).toEqual(["ball", "commentary"]);
      expect(got[1]).toEqual(line);
      await Promise.all([chatOnly.waitFor(1), plain.waitFor(1)]);
      await sleep(50);
      expect(chatOnly.messages.map((m) => m.type)).toEqual(["ball"]);
      expect(plain.messages.map((m) => m.type)).toEqual(["ball"]);
      await Promise.all([close(wants), close(chatOnly), close(plain)]);
    } finally {
      await hub.close();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("refuses commentary=yes with 400", async () => {
    const srv = await startServer();
    try {
      const id = await newMatch();
      expect((await upgradeStatus(srv.url(`matchId=${id}&commentary=yes`))).status).toBe(400);
    } finally {
      await stopServer(srv);
    }
  });
});

describe("WebSocket simulator notices", () => {
  it("tells simulator=1 clients the current state on connect and every change; others get balls only", async () => {
    const bus = new InMemoryBallBus();
    const simulatorBus = new InMemorySimulatorBus();
    const server = createServer(createApp());
    const id = await newMatch();
    let current: SimulatorNotice = { type: "simulator", matchId: id, paused: true, resumesAt: "2026-12-26T10:05:00.000Z", intervalMs: 2000 };
    const hub = attachHub(server, bus, {
      heartbeatMs: 30_000,
      simulatorBus,
      simulatorNotice: (matchId) => (matchId === id ? current : null),
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    const url = (q: string) => `ws://localhost:${port}/ws?${q}`;
    try {
      const wants = await connect(url(`matchId=${id}&simulator=1`));
      const plain = await connect(url(`matchId=${id}`));
      expect(await wants.waitFor(1)).toEqual([current]);

      current = { ...current, paused: false, resumesAt: null };
      simulatorBus.publish(current);
      const [ball] = await commitBalls(id, 1);
      bus.publish(ball!);

      const got = await wants.waitFor(3);
      expect(got.slice(1)).toEqual([current, ball]);
      await plain.waitFor(1);
      await sleep(50);
      expect(plain.messages).toEqual([ball]);
      await Promise.all([close(wants), close(plain)]);
    } finally {
      await hub.close();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("refuses simulator=yes with 400", async () => {
    const srv = await startServer();
    try {
      const id = await newMatch();
      expect((await upgradeStatus(srv.url(`matchId=${id}&simulator=yes`))).status).toBe(400);
    } finally {
      await stopServer(srv);
    }
  });
});

describe("WebSocket innings summaries", () => {
  it("sends summaries only to clients that ask with summary=1", async () => {
    const bus = new InMemoryBallBus();
    const summaryBus = new InMemorySummaryBus();
    const server = createServer(createApp());
    const hub = attachHub(server, bus, { heartbeatMs: 30_000, summaryBus });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    const url = (q: string) => `ws://localhost:${port}/ws?${q}`;
    try {
      const id = await newMatch();
      const wants = await connect(url(`matchId=${id}&summary=1`));
      const plain = await connect(url(`matchId=${id}`));
      await sleep(50);
      const [ball] = await commitBalls(id, 1);
      bus.publish(ball!);
      const summary = {
        type: "summary" as const, matchId: id, game: 1, innings: 1 as const, summary: "IND made 0/0.",
        highlights: ["One.", "Two.", "Three."] as [string, string, string], source: "template" as const, createdAt: new Date().toISOString(),
      };
      summaryBus.publish(summary);
      expect((await wants.waitFor(2))[1]).toEqual(summary);
      await plain.waitFor(1);
      await sleep(50);
      expect(plain.messages.map((m) => m.type)).toEqual(["ball"]);
      await Promise.all([close(wants), close(plain)]);
    } finally {
      await hub.close();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("refuses summary=yes with 400", async () => {
    const srv = await startServer();
    try {
      const id = await newMatch();
      expect((await upgradeStatus(srv.url(`matchId=${id}&summary=yes`))).status).toBe(400);
    } finally {
      await stopServer(srv);
    }
  });
});
