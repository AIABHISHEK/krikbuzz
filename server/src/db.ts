import pg from "pg";
import { config } from "./config.js";

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: 10,
  // TCP keepalive helps detect silently dropped connections (e.g. the simulator's lock connection).
  keepAlive: true,
});

// An idle client erroring (e.g. Postgres restarted) must not crash the process.
pool.on("error", (err) => {
  console.error("Postgres pool error:", err.message);
});

/** Anything that can run a query: the pool or one checked-out client. */
export type Db = Pick<pg.ClientBase, "query">;

export async function closeDb(): Promise<void> {
  await pool.end();
}
