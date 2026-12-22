// Runs once before all tests: creates the test database if needed,
// applies migrations, and empties the tables.
import { fileURLToPath } from "node:url";
import { runner } from "node-pg-migrate";
import pg from "pg";

export default async function setup() {
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl || !new URL(testUrl).pathname.endsWith("_test")) {
    throw new Error(`Refusing to run tests against a non-test database: ${testUrl}`);
  }

  const dbName = new URL(testUrl).pathname.slice(1);
  const adminUrl = new URL(testUrl);
  adminUrl.pathname = "/postgres";

  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
  if (!rowCount) await admin.query(`CREATE DATABASE "${dbName.replace(/"/g, "")}"`);
  await admin.end();

  await runner({
    databaseUrl: testUrl,
    dir: fileURLToPath(new URL("../migrations", import.meta.url)),
    direction: "up",
    migrationsTable: "pgmigrations",
    log: () => {},
  });

  const client = new pg.Client({ connectionString: testUrl });
  await client.connect();
  await client.query("TRUNCATE users, matches, balls, predictions, chat_messages, commentary RESTART IDENTITY CASCADE");
  await client.end();
}
