import { createServer } from "node:http";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { closeDb } from "./db.js";

const server = createServer(createApp());

server.listen(config.port, () => {
  console.log(`Krikbuzz server listening on http://localhost:${config.port}`);
});

function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  server.close(() => {
    closeDb().finally(() => process.exit(0));
  });
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
