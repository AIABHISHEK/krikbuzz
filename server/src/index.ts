import { createServer } from "node:http";
import { createApp } from "./app.js";
import { CommentaryService } from "./commentary/service.js";
import { GeminiWriter } from "./commentary/writer.js";
import { config } from "./config.js";
import { closeDb } from "./db.js";
import { memoryTransport, redisTransport } from "./realtime/transport.js";
import { connectRedis } from "./redis/connection.js";
import { attachHub } from "./realtime/hub.js";
import { WicketAlerts, webPushTransport } from "./push/alerts.js";
import { broadcastBalls } from "./simulator/broadcast.js";
import { createDemoSimulator } from "./simulator/demo.js";
import { wireSimulator } from "./simulator/endpoint.js";
import { DEMO_TEAMS } from "./simulator/teams.js";
import { SummaryService } from "./summary/service.js";
import { GeminiSummaryWriter } from "./summary/writer.js";

// With REDIS_URL, every server shares balls, chat, commentary, notices and limits through Redis.
const link = config.redis.url ? await connectRedis(config.redis.url, config.redis.prefix) : null;
const transport = link ? redisTransport(link) : memoryTransport();
const { bus, chatBus, commentaryBus, simulatorBus, summaryBus } = transport;
const simulator = config.simulator.enabled ? createDemoSimulator() : null;
const wiring = simulator
  ? wireSimulator(simulator, { autoResumeMs: config.simulator.autoResumeMs, simulatorBus, link })
  : null;
await Promise.all([transport.ready, wiring?.ready]);

const server = createServer(
  createApp({
    chat: { bus: chatBus, limiter: transport.chatLimiter },
    ask: { limiter: transport.askLimiter },
    simulator: { controlFor: (matchId) => wiring?.controlFor(matchId) ?? null },
  }),
);
const hub = attachHub(server, bus, {
  heartbeatMs: config.ws.heartbeatMs,
  chatBus,
  commentaryBus,
  simulatorBus,
  summaryBus,
  simulatorNotice: (matchId) => wiring?.noticeFor(matchId) ?? null,
});

const { gemini } = config;
const commentary = new CommentaryService({
  writer: config.commentary.ai && gemini.apiKey ? new GeminiWriter(gemini.apiKey, gemini.model, gemini.timeoutMs) : null,
  roster: DEMO_TEAMS.flatMap((team) => team.players),
  maxInFlight: config.commentary.maxInFlight,
  aiPerMinute: config.commentary.aiPerMinute,
  publish: (line) => commentaryBus.publish(line),
});

// Wicket alerts: only the server running the simulator sends them, after each ball goes out.
const alerts =
  config.push.publicKey && config.push.privateKey
    ? new WicketAlerts({
        send: webPushTransport(config.push),
        allowedHosts: config.push.allowedHosts,
        concurrency: config.push.concurrency,
      })
    : null;

const summaries = new SummaryService({
  writer: config.summary.ai && gemini.apiKey ? new GeminiSummaryWriter(gemini.apiKey, gemini.model, config.summary.timeoutMs) : null,
  roster: DEMO_TEAMS.flatMap((team) => team.players),
  aiPerMinute: config.summary.aiPerMinute,
  publish: (message) => summaryBus.publish(message),
});

// The simulator emits a ball only after it is committed, so the hub can always replay it.
if (simulator) {
  broadcastBalls(simulator, alerts ? { bus, commentary, alerts } : { bus, commentary });
  // After the innings' last ball has gone out; the summary follows when ready.
  simulator.on("inningsEnd", (end) => summaries.handle(end));
  // A new leader writes any summary the old one did not get to (an innings that ended just before it stopped).
  simulator.on("lead", ({ matchId, gameNo }) => {
    const game = simulator.game;
    if (game && (game.innings === 2 || game.gameOver)) summaries.handle({ matchId, gameNo, innings: 1 });
    if (game?.gameOver) summaries.handle({ matchId, gameNo, innings: 2 });
  });
}

server.listen(config.port, () => {
  const shared = link ? `shared through Redis as ${link.instanceId}` : "single server, no Redis";
  console.log(`Krikbuzz server listening on http://localhost:${config.port} (WebSocket at /ws, ${shared})`);
  if (!alerts) console.log("Wicket alerts: off (no VAPID keys)");
  simulator?.run();
});

async function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  wiring?.control.close();
  await simulator?.stop().catch((err) => console.error("Simulator stop failed:", err));
  await commentary.idle().catch((err) => console.error("Commentary drain failed:", err));
  await alerts?.idle().catch((err) => console.error("Wicket alerts drain failed:", err));
  await summaries.idle().catch((err) => console.error("Summary drain failed:", err));
  await hub.close().catch((err) => console.error("WebSocket hub close failed:", err));
  await link?.close();
  server.close(() => {
    closeDb().finally(() => process.exit(0));
  });
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
