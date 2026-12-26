// Starts two servers (ports 4000 and 4001 by default) sharing Postgres and Redis, to try
// the 2-instance setup locally. Both run the simulator; the advisory lock picks one.
// Stop with Ctrl+C. Ports: PAIR_PORTS=4000,4001.
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";

if (!config.redis.url) {
  console.error("Set REDIS_URL: two servers share balls and chat only through Redis.");
  process.exit(1);
}

const cli = fileURLToPath(import.meta.resolve("tsx/cli"));
const entry = fileURLToPath(new URL("../index.ts", import.meta.url));
const ports = (process.env.PAIR_PORTS ?? "4000,4001").split(",").map((p) => p.trim());

const children: ChildProcess[] = ports.map((port) => {
  const child = spawn(process.execPath, [cli, "watch", entry], {
    env: { ...process.env, PORT: port },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const prefix = (chunk: Buffer) =>
    chunk
      .toString()
      .split(/\r?\n/)
      .filter((line) => line.length > 0)
      .map((line) => `[${port}] ${line}`)
      .join("\n") + "\n";
  child.stdout!.on("data", (chunk: Buffer) => process.stdout.write(prefix(chunk)));
  child.stderr!.on("data", (chunk: Buffer) => process.stderr.write(prefix(chunk)));
  child.on("exit", (code) => console.log(`[${port}] exited (${code ?? "signal"})`));
  return child;
});

const stop = () => {
  for (const child of children) child.kill("SIGTERM");
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
