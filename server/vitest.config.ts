import dotenv from "dotenv";
import { defineConfig } from "vitest/config";

dotenv.config({ path: new URL("../.env", import.meta.url), quiet: true });

// Tests run against a separate database so they never touch dev data.
function testDatabaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const url = new URL(process.env.DATABASE_URL ?? "postgres://krikbuzz:krikbuzz@localhost:5432/krikbuzz");
  url.pathname = `${url.pathname.replace(/^\//, "")}_test`;
  return url.toString();
}

// Also exposed to test/global-setup.ts, which runs in this process (test.env only reaches workers).
process.env.TEST_DATABASE_URL = testDatabaseUrl();
// Redis tests talk to this server with their own key prefix; nothing else in the tests uses Redis.
const testRedisUrl = process.env.TEST_REDIS_URL || process.env.REDIS_URL || "redis://localhost:6379";

const env = {
  NODE_ENV: "test",
  DATABASE_URL: process.env.TEST_DATABASE_URL,
  // Fast hashing in tests only.
  BCRYPT_ROUNDS: "4",
  // Tests never call Gemini, even when .env has a key.
  GEMINI_API_KEY: "",
  // The app under test runs as one server (in memory) unless a test wires Redis in itself.
  REDIS_URL: "",
  // Wicket alerts off unless a test passes its own keys and push service.
  VAPID_PUBLIC_KEY: "",
  VAPID_PRIVATE_KEY: "",
  TEST_REDIS_URL: testRedisUrl,
};

export default defineConfig({
  test: {
    projects: [
      {
        // Pure functions: no database or Docker needed.
        test: { name: "unit", include: ["test/scoring/**/*.test.ts", "test/simulator/**/*.test.ts", "test/unit/**/*.test.ts"], env },
      },
      {
        // HTTP and database tests against the _test database.
        test: {
          name: "db",
          include: ["test/**/*.test.ts"],
          exclude: ["test/scoring/**", "test/simulator/**", "test/unit/**"],
          globalSetup: ["test/global-setup.ts"],
          env,
        },
      },
    ],
  },
});
