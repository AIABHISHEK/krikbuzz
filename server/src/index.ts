import { createServer } from "node:http";
import { createApp } from "./app.js";
import { CommentaryService } from "./commentary/service.js";
import { GeminiWriter } from "./commentary/writer.js";
import { config } from "./config.js";
import { closeDb } from "./db.js";
import { InMemoryBallBus } from "./realtime/bus.js";
import { InMemoryChatBus } from "./realtime/chatBus.js";
import { InMemoryCommentaryBus } from "./realtime/commentaryBus.js";
import { InMemorySimulatorBus } from "./realtime/simulatorBus.js";
import { attachHub } from "./realtime/hub.js";
import { broadcastBalls } from "./simulator/broadcast.js";
import { SimulatorControl } from "./simulator/control.js";
import { createDemoSimulator } from "./simulator/demo.js";
import { DEMO_TEAMS } from "./simulator/teams.js";

const bus = new InMemoryBallBus();
const chatBus = new InMemoryChatBus();
const commentaryBus = new InMemoryCommentaryBus();
const simulatorBus = new InMemorySimulatorBus();
const simulator = config.simulator.enabled ? createDemoSimulator() : null;
const control = simulator
  ? new SimulatorControl(simulator, {
      autoResumeMs: config.simulator.autoResumeMs,
      publish: (notice) => simulatorBus.publish(notice),
    })
  : null;
const controlFor = (matchId: string) => (control && matchId === simulator?.status.matchId ? control : null);

const server = createServer(createApp({ chat: { bus: chatBus }, simulator: { controlFor } }));
const hub = attachHub(server, bus, {
  heartbeatMs: config.ws.heartbeatMs,
  chatBus,
  commentaryBus,
  simulatorBus,
  simulatorNotice: (matchId) => controlFor(matchId)?.notice() ?? null,
});

const { gemini } = config;
const commentary = new CommentaryService({
  writer: config.commentary.ai && gemini.apiKey ? new GeminiWriter(gemini.apiKey, gemini.model, gemini.timeoutMs) : null,
  roster: DEMO_TEAMS.flatMap((team) => team.players),
  maxInFlight: config.commentary.maxInFlight,
  aiPerMinute: config.commentary.aiPerMinute,
  publish: (line) => commentaryBus.publish(line),
});

// The simulator emits a ball only after it is committed, so the hub can always replay it.
if (simulator) broadcastBalls(simulator, { bus, commentary });

server.listen(config.port, () => {
  console.log(`Krikbuzz server listening on http://localhost:${config.port} (WebSocket at /ws)`);
  simulator?.run();
});

async function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  control?.close();
  await simulator?.stop().catch((err) => console.error("Simulator stop failed:", err));
  await commentary.idle().catch((err) => console.error("Commentary drain failed:", err));
  await hub.close().catch((err) => console.error("WebSocket hub close failed:", err));
  server.close(() => {
    closeDb().finally(() => process.exit(0));
  });
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
