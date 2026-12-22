import dotenv from "dotenv";

// The .env file lives at the repo root, two levels up from src/ or dist/.
// Variables already set in the environment (e.g. by tests) take precedence.
dotenv.config({ path: new URL("../../.env", import.meta.url), quiet: true });

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number.parseInt(raw, 10);
  if (Number.isNaN(value)) throw new Error(`Env ${name} must be an integer, got "${raw}"`);
  return value;
}

const nodeEnv = process.env.NODE_ENV ?? "development";
const isProduction = nodeEnv === "production";

function jwtSecret(): string {
  const secret = process.env.JWT_SECRET ?? "";
  const weak = secret.length < 32 || secret.startsWith("change-me");
  if (weak && isProduction) {
    throw new Error("JWT_SECRET must be set to a random string of at least 32 characters in production");
  }
  return weak ? "dev-only-insecure-secret-do-not-use-in-production" : secret;
}

export const config = {
  port: intFromEnv("PORT", 4000),
  nodeEnv,
  isProduction,
  databaseUrl: process.env.DATABASE_URL ?? "postgres://krikbuzz:krikbuzz@localhost:5432/krikbuzz",
  jwtSecret: jwtSecret(),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? "7d",
  bcryptRounds: intFromEnv("BCRYPT_ROUNDS", 10),
} as const;
