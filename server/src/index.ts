import { createServer } from "node:http";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { closeDb } from "./db.js";
import { createDemoSimulator } from "./simulator/demo.js";

const server = createServer(createApp());
const simulator = config.simulator.enabled ? createDemoSimulator() : null;

server.listen(config.port, () => {
  console.log(`Krikbuzz server listening on http://localhost:${config.port}`);
  simulator?.run();
});

async function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  await simulator?.stop().catch((err) => console.error("Simulator stop failed:", err));
  server.close(() => {
    closeDb().finally(() => process.exit(0));
  });
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
