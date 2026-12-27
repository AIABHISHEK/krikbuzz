import { EventEmitter } from "node:events";
import { generateRequestDetails, generateVAPIDKeys } from "web-push";
import { describe, expect, it } from "vitest";
import type { BallRow } from "../../src/balls/repo.js";
import type { ScoreAfter } from "../../src/commentary/facts.js";
import { pushOptions, topicFor, wicketAlert, WicketAlerts, type PushTarget } from "../../src/push/alerts.js";
import { allowedEndpoint } from "../../src/push/endpoint.js";
import type { PushSubscriptionRow } from "../../src/push/repo.js";
import { InMemoryBallBus } from "../../src/realtime/bus.js";
import { broadcastBalls } from "../../src/simulator/broadcast.js";
import type { SimulatorEvents } from "../../src/simulator/simulator.js";

const HOSTS = ["fcm.googleapis.com", "*.push.services.mozilla.com", "*.notify.windows.com", "*.push.apple.com"];

const ball = (over: Partial<BallRow> = {}): BallRow => ({
  match_id: "demo", game_no: 1, seq: 27, innings: 1, over_no: 4, ball_in_over: 2, batting_team: "Coastal Cyclones",
  batter: "Dev Marlow", non_striker: "Arin Vale", bowler: "Kiran Holt", runs_bat: 0, extras_type: null,
  extras_runs: 0, is_legal: true, wicket_kind: "lbw", wicket_player: "Dev Marlow", created_at: new Date(0), ...over,
});
const score: ScoreAfter = { runs: 28, wickets: 4, legalBalls: 27, target: null, oversPerInnings: 5 };

describe("wicketAlert", () => {
  it("names the batter out, how, the score and the overs", () => {
    expect(wicketAlert(ball(), score)).toEqual({
      title: "Wicket: Dev Marlow",
      body: "Leg before wicket, Kiran Holt. Coastal Cyclones 28/4 after 4.3 overs.",
      url: "/match/demo",
      tag: "wicket-demo",
    });
    // A run out can be the non-striker; whole overs read "5 overs".
    expect(
      wicketAlert(ball({ wicket_kind: "run out", wicket_player: "Arin Vale" }), { ...score, legalBalls: 30 }),
    ).toMatchObject({ title: "Wicket: Arin Vale", body: "Run out. Coastal Cyclones 28/4 after 5 overs." });
    expect(wicketAlert(ball({ wicket_kind: "caught" }), score)?.body).toMatch(/^Caught off Kiran Holt\./);
  });

  it("is null for a ball without a wicket", () => {
    expect(wicketAlert(ball({ wicket_kind: null, wicket_player: null, runs_bat: 4 }), score)).toBeNull();
  });

  it("makes a valid Web Push topic from any match id", () => {
    expect(topicFor("demo")).toBe("wicket-demo");
    expect(topicFor("a match/with spaces+and-a-very-long-name")).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
  });
});

describe("allowedEndpoint", () => {
  it.each([
    ["https://fcm.googleapis.com/fcm/send/abc", true],
    ["https://updates.push.services.mozilla.com/wpush/v2/abc", true],
    ["https://wns2-par02p.notify.windows.com/w/?token=abc", true],
    ["https://web.push.apple.com/QGx", true],
    ["http://fcm.googleapis.com/fcm/send/abc", false],
    ["https://fcm.googleapis.com:8443/fcm/send/abc", false],
    ["https://user:pass@fcm.googleapis.com/fcm/send/abc", false],
    ["https://evil.example.com/fcm.googleapis.com", false],
    ["https://fcm.googleapis.com.evil.example.com/x", false],
    ["https://push.services.mozilla.com.evil.example.com/x", false],
    // "*.x" means subdomains of x, not any host ending in the same letters.
    ["https://evilpush.services.mozilla.com/x", false],
    ["https://localhost/internal", false],
    ["https://169.254.169.254/latest/meta-data", false],
    ["not a url", false],
  ])("%s -> %s", (endpoint, ok) => {
    expect(allowedEndpoint(endpoint, HOSTS)).toBe(ok);
  });
});

describe("the Web Push request", () => {
  it("is encrypted, signed with our VAPID key, short-lived, urgent and replaces older wicket alerts", async () => {
    const vapid = { ...generateVAPIDKeys(), subject: "mailto:admin@example.com", ttlSeconds: 60 };
    // A browser's subscription keys: an ECDH P-256 public key and 16 random bytes.
    const ecdh = (await import("node:crypto")).createECDH("prime256v1");
    ecdh.generateKeys();
    const target = {
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      keys: { p256dh: ecdh.getPublicKey("base64url"), auth: crypto.getRandomValues(Buffer.alloc(16)).toString("base64url") },
    };
    const details = generateRequestDetails(target, JSON.stringify({ title: "Wicket: Dev Marlow" }), pushOptions(vapid, "wicket-demo"));
    expect(details.endpoint).toBe(target.endpoint);
    expect(details.headers).toMatchObject({ TTL: 60, Urgency: "high", Topic: "wicket-demo", "Content-Encoding": "aes128gcm" });
    expect(String(details.headers.Authorization)).toMatch(new RegExp(`^vapid t=.+, k=${vapid.publicKey}$`));
    expect(Buffer.isBuffer(details.body)).toBe(true);
    expect(details.body!.toString()).not.toContain("Dev Marlow");
  });
});

describe("WicketAlerts", () => {
  const sub = (i: number, endpoint = `https://fcm.googleapis.com/fcm/send/${i}`): PushSubscriptionRow => ({
    id: String(i), match_id: "demo", user_id: `u${i}`, endpoint, p256dh: "p", auth: "a",
  });

  function setup(subs: PushSubscriptionRow[], send: (t: PushTarget, payload: string, topic: string) => Promise<unknown>, concurrency = 10) {
    const removed: string[] = [];
    const logs: string[] = [];
    const alerts = new WicketAlerts({
      send,
      allowedHosts: HOSTS,
      concurrency,
      list: async () => subs,
      remove: async (id) => void removed.push(id),
      log: (m) => logs.push(m),
    });
    return { alerts, removed, logs };
  }

  it("sends the alert to every subscription of the match, a few at a time", async () => {
    let inFlight = 0;
    let most = 0;
    const sent: { endpoint: string; payload: unknown; topic: string }[] = [];
    const subs = Array.from({ length: 25 }, (_, i) => sub(i));
    const { alerts, logs } = setup(
      subs,
      async (t, payload, topic) => {
        inFlight += 1;
        most = Math.max(most, inFlight);
        await new Promise((r) => setTimeout(r, 2));
        sent.push({ endpoint: t.endpoint, payload: JSON.parse(payload), topic });
        inFlight -= 1;
      },
      4,
    );
    alerts.handle(ball(), score);
    await alerts.idle();
    expect(sent).toHaveLength(25);
    expect(most).toBe(4);
    expect(sent[0]).toEqual({
      endpoint: subs[0]!.endpoint,
      topic: "wicket-demo",
      payload: { title: "Wicket: Dev Marlow", body: "Leg before wicket, Kiran Holt. Coastal Cyclones 28/4 after 4.3 overs.", url: "/match/demo", tag: "wicket-demo" },
    });
    expect(logs).toEqual(["Wicket alert for demo: sent 25 of 25"]);
  });

  it("sends nothing for other balls, and logs nothing when no fan has alerts on", async () => {
    let calls = 0;
    const { alerts, logs } = setup([sub(1)], async () => void calls++);
    alerts.handle(ball({ wicket_kind: null, wicket_player: null }), score);
    await alerts.idle();
    expect(calls).toBe(0);
    const empty = setup([], async () => void calls++);
    empty.alerts.handle(ball(), score);
    await empty.alerts.idle();
    expect([...logs, ...empty.logs]).toEqual([]);
  });

  it("removes subscriptions the push service says are gone, and logs other failures once", async () => {
    const fail = (statusCode: number) => Object.assign(new Error(`status ${statusCode}`), { statusCode });
    const { alerts, removed, logs } = setup([sub(1), sub(2), sub(3), sub(4), sub(5)], async (t) => {
      if (t.endpoint.endsWith("/1")) throw fail(410);
      if (t.endpoint.endsWith("/2")) throw fail(404);
      if (t.endpoint.endsWith("/3")) throw fail(500);
      if (t.endpoint.endsWith("/4")) throw new Error("socket hang up");
    });
    alerts.handle(ball(), score);
    await alerts.idle();
    expect(removed.sort()).toEqual(["1", "2"]);
    expect(logs).toEqual(["Wicket alert for demo: sent 1 of 5, removed 2 expired, 2 failed (last: socket hang up)"]);
  });

  it("never sends to an address that is not a push service", async () => {
    const sent: string[] = [];
    const { alerts } = setup([sub(1), sub(2, "https://internal.example.com/hook")], async (t) => void sent.push(t.endpoint));
    alerts.handle(ball(), score);
    await alerts.idle();
    expect(sent).toEqual(["https://fcm.googleapis.com/fcm/send/1"]);
  });

  it("goes out after the ball, which never waits for it", async () => {
    const simulator = new EventEmitter<SimulatorEvents>();
    const bus = new InMemoryBallBus();
    const order: string[] = [];
    bus.subscribe("demo", (b) => order.push(`ball ${b.seq}`));
    let release: () => void = () => {};
    const { alerts } = setup([sub(1)], () => new Promise<void>((r) => (release = () => { order.push("alert"); r(); })));
    broadcastBalls(simulator, { bus, commentary: { handle: () => {} }, alerts });
    simulator.emit("ball", ball(), score);
    expect(order).toEqual(["ball 27"]);

    // The alerts are only started once the ball is out.
    const calls: string[] = [];
    const other = new EventEmitter<SimulatorEvents>();
    const otherBus = new InMemoryBallBus();
    otherBus.subscribe("demo", () => calls.push("ball"));
    broadcastBalls(other, { bus: otherBus, commentary: { handle: () => {} }, alerts: { handle: () => void calls.push("alerts") } });
    other.emit("ball", ball(), score);
    expect(calls).toEqual(["ball", "alerts"]);
    await new Promise((r) => setTimeout(r, 5));
    release();
    await alerts.idle();
    expect(order).toEqual(["ball 27", "alert"]);
  });
});
