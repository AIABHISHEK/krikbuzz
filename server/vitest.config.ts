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

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/global-setup.ts"],
    env: {
      NODE_ENV: "test",
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      // Fast hashing in tests only.
      BCRYPT_ROUNDS: "4",
    },
  },
});
