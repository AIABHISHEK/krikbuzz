// WebSocket load test: N fans on one or more servers, checking every ball reaches every
// fan within the limit, once and in order, and that reconnecting fans get what they missed.
//
//   npm run loadtest -- --url ws://localhost:4000,ws://localhost:4001 --clients 50 --seconds 60
//
// Options: --url (comma-separated, fans are spread across them), --match demo, --clients 50,
// --seconds 60, --reconnect 10 (fans that drop halfway and come back with since),
// --offline 5 (seconds they stay away), --max-ms 1000.
// Exit code 0 when every check passes, 1 otherwise.
import { parseArgs } from "node:util";
import { WebSocket } from "ws";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "ws://localhost:4000" },
    match: { type: "string", default: "demo" },
    clients: { type: "string", default: "50" },
    seconds: { type: "string", default: "60" },
    reconnect: { type: "string", default: "10" },
    offline: { type: "string", default: "5" },
    "max-ms": { type: "string", default: "1000" },
  },
});
const urls = values.url.split(",").map((u) => u.trim().replace(/\/+$/, ""));
const clientCount = Number(values.clients);
const seconds = Number(values.seconds);
const reconnectCount = Math.min(Number(values.reconnect), clientCount);
const offlineMs = Number(values.offline) * 1000;
const maxMs = Number(values["max-ms"]);

interface Received {
  seq: number;
  at: number;
  createdAt: number;
  /** Stored before the fan came back: a replay, not a live ball. */
  replayed: boolean;
}

interface Fan {
  id: number;
  url: string;
  ws: WebSocket | null;
  got: Received[];
  backAt: number | null;
  errors: string[];
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function open(fan: Fan, since: number | null): Promise<void> {
  const query = new URLSearchParams({ matchId: values.match });
  if (since !== null) query.set("since", String(since));
  return new Promise((resolve) => {
    const ws = new WebSocket(`${fan.url}/ws?${query}`);
    fan.ws = ws;
    ws.on("open", () => resolve());
    ws.on("message", (data) => {
      const at = Date.now();
      const message = JSON.parse(String(data)) as { type?: string; seq?: number; created_at?: string };
      if (message.type !== "ball" || typeof message.seq !== "number") return;
      const createdAt = Date.parse(message.created_at ?? "");
      fan.got.push({ seq: message.seq, at, createdAt, replayed: fan.backAt !== null && createdAt < fan.backAt });
    });
    ws.on("error", (err) => {
      fan.errors.push(err.message);
      resolve();
    });
  });
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}
const fmt = (ms: number) => (Number.isNaN(ms) ? "-" : `${Math.round(ms)} ms`);

const fans: Fan[] = Array.from({ length: clientCount }, (_, i) => ({
  id: i + 1,
  url: urls[i % urls.length]!,
  ws: null,
  got: [],
  backAt: null,
  errors: [],
}));

console.log(`Load test: ${clientCount} fans on ${urls.join(", ")}, match ${values.match}, ${seconds} s, limit ${maxMs} ms`);
await Promise.all(fans.map((fan) => open(fan, null)));
const connected = fans.filter((f) => f.ws?.readyState === WebSocket.OPEN).length;
console.log(`Connected: ${connected}/${clientCount}`);
const startedAt = Date.now();

// Halfway: some fans drop, stay away, and come back with the last seq they got.
const dropping = fans.slice(0, reconnectCount);
await sleep((seconds * 1000) / 2);
for (const fan of dropping) fan.ws?.terminate();
await sleep(offlineMs);
await Promise.all(
  dropping.map((fan) => {
    fan.backAt = Date.now();
    return open(fan, fan.got.at(-1)?.seq ?? null);
  }),
);
await sleep(Math.max(0, startedAt + seconds * 1000 - Date.now()));
const endedAt = Date.now();
for (const fan of fans) fan.ws?.close();

// Every ball stored up to 1.5 s before the end must have reached every fan.
const all = fans.flatMap((f) => f.got);
const settled = all.filter((r) => r.createdAt <= endedAt - 1500).map((r) => r.seq);
const target = settled.length ? Math.max(...settled) : 0;

const problems: string[] = [];
for (const fan of fans) {
  if (fan.errors.length) problems.push(`fan ${fan.id}: ${fan.errors[0]}`);
  const seqs = fan.got.map((r) => r.seq);
  if (seqs.length === 0) {
    problems.push(`fan ${fan.id} (${fan.url}) got no balls`);
    continue;
  }
  for (let i = 1; i < seqs.length; i++) {
    if (seqs[i] === seqs[i - 1]) problems.push(`fan ${fan.id}: seq ${seqs[i]} twice`);
    else if (seqs[i]! < seqs[i - 1]!) problems.push(`fan ${fan.id}: seq ${seqs[i]} after ${seqs[i - 1]}`);
    else if (seqs[i]! > seqs[i - 1]! + 1) problems.push(`fan ${fan.id}: missed seq ${seqs[i - 1]! + 1}-${seqs[i]! - 1}`);
  }
  if (seqs.at(-1)! < target) problems.push(`fan ${fan.id}: last seq ${seqs.at(-1)}, expected up to ${target}`);
}

// Delivery time: received minus stored (needs the server's clock close to this one).
const live = all.filter((r) => !r.replayed && Number.isFinite(r.createdAt));
const delays = live.map((r) => r.at - r.createdAt).sort((a, b) => a - b);
// Spread: first to last fan for each ball. Independent of clocks.
const bySeq = new Map<number, number[]>();
for (const r of live) bySeq.set(r.seq, [...(bySeq.get(r.seq) ?? []), r.at]);
const spreads = [...bySeq.values()].map((times) => Math.max(...times) - Math.min(...times)).sort((a, b) => a - b);
const slow = delays.filter((d) => d > maxMs).length;
if (slow) problems.push(`${slow} deliveries took over ${maxMs} ms`);
const skewed = delays.length > 0 && delays[0]! < -50;

const replayed = dropping.map((f) => f.got.filter((r) => r.replayed).length);
console.log(`Balls seen: ${bySeq.size} live (seq ${Math.min(...bySeq.keys())}-${Math.max(...bySeq.keys())}), ${live.length} deliveries`);
console.log(`Delivery time: p50 ${fmt(percentile(delays, 50))}, p95 ${fmt(percentile(delays, 95))}, max ${fmt(delays.at(-1) ?? NaN)}`);
console.log(`Spread first to last fan: p50 ${fmt(percentile(spreads, 50))}, max ${fmt(spreads.at(-1) ?? NaN)}`);
if (skewed) console.log("Note: some delivery times are negative, so the server clock differs from this one; trust the spread.");
console.log(
  `Reconnect: ${dropping.length} fans away ${offlineMs / 1000} s, replayed ${Math.min(...replayed)}-${Math.max(...replayed)} balls each, then live`,
);

if (problems.length) {
  console.log(`FAIL: ${problems.length} problem(s)`);
  for (const p of problems.slice(0, 20)) console.log(`  - ${p}`);
  process.exit(1);
}
console.log(`PASS: every ball reached every fan once, in order, within ${maxMs} ms; reconnecting fans got every missed ball first`);
process.exit(0);
