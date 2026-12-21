import pg from "pg";
import { config } from "./config.js";

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: 10,
});

// An idle client erroring (e.g. Postgres restarted) must not crash the process.
pool.on("error", (err) => {
  console.error("Postgres pool error:", err.message);
});

export async function closeDb(): Promise<void> {
  await pool.end();
}
