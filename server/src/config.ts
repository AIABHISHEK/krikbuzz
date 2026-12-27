import { fileURLToPath } from "node:url";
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
  redis: {
    // Empty means one server: balls, chat and limits stay in this process's memory.
    url: process.env.REDIS_URL ?? "",
    // Channels and keys start with this, so two apps (or test runs) on one Redis never mix.
    prefix: process.env.REDIS_PREFIX || "krikbuzz",
  },
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? "7d",
  bcryptRounds: intFromEnv("BCRYPT_ROUNDS", 10),
  ws: {
    // Ping interval; a client that misses one ping is dropped.
    heartbeatMs: intFromEnv("WS_HEARTBEAT_MS", 30000),
  },
  gemini: {
    // Empty means no AI: chat is then moderated by the local word filter alone.
    apiKey: process.env.GEMINI_API_KEY ?? "",
    model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
    timeoutMs: intFromEnv("GEMINI_TIMEOUT_MS", 3000),
  },
  chat: {
    // The brief: 5 messages per 10 seconds per fan.
    rateLimit: intFromEnv("CHAT_RATE_LIMIT", 5),
    rateWindowMs: intFromEnv("CHAT_RATE_WINDOW_MS", 10000),
  },
  commentary: {
    // "off": template lines only, no Gemini calls (also the case without GEMINI_API_KEY).
    ai: process.env.COMMENTARY_AI !== "off",
    maxInFlight: intFromEnv("COMMENTARY_MAX_IN_FLIGHT", 2),
    // Gemini's free tier allows 15 requests a minute per key, shared with chat moderation and Ask.
    aiPerMinute: intFromEnv("COMMENTARY_AI_PER_MINUTE", 6),
  },
  // Express "trust proxy": behind a host's proxy, how to find the fan's IP (Ask's limit
  // for signed-out fans). Empty: not behind a proxy. A number counts proxy hops.
  trustProxy: process.env.TRUST_PROXY ?? "",
  // The built web app (web/dist), served on the same origin in production.
  webDist:
    process.env.WEB_DIST ?? (isProduction ? fileURLToPath(new URL("../../web/dist/", import.meta.url)) : ""),
  push: {
    // Wicket alerts (Web Push). Off unless both keys are set: npx web-push generate-vapid-keys.
    publicKey: process.env.VAPID_PUBLIC_KEY ?? "",
    privateKey: process.env.VAPID_PRIVATE_KEY ?? "",
    // Sent to the browsers' push services as a contact; not shown to fans.
    subject: process.env.VAPID_SUBJECT || "mailto:admin@example.com",
    // A wicket is old news after a minute: the push service drops it if not delivered by then.
    ttlSeconds: intFromEnv("PUSH_TTL_SECONDS", 60),
    concurrency: intFromEnv("PUSH_CONCURRENCY", 10),
    // Subscriptions may only point at these push services (the server sends to that URL).
    allowedHosts: (process.env.PUSH_ALLOWED_HOSTS ||
      "fcm.googleapis.com,*.push.services.mozilla.com,*.notify.windows.com,*.push.apple.com")
      .split(",")
      .map((h) => h.trim())
      .filter(Boolean),
  },
  summary: {
    // Two summaries a game; "off" uses template summaries only.
    ai: process.env.SUMMARY_AI !== "off",
    aiPerMinute: intFromEnv("SUMMARY_AI_PER_MINUTE", 2),
    // Longer than a commentary line's: one bigger call per innings, and nothing waits on it.
    timeoutMs: intFromEnv("SUMMARY_TIMEOUT_MS", 8000),
  },
  ask: {
    // Questions per fan (or per IP address when signed out).
    rateLimit: intFromEnv("ASK_RATE_LIMIT", 5),
    rateWindowMs: intFromEnv("ASK_RATE_WINDOW_MS", 60000),
    // Per server. With Redis there are 2+ servers sharing one Gemini key, so each takes half.
    aiPerMinute: intFromEnv("ASK_AI_PER_MINUTE", process.env.REDIS_URL ? 2 : 4),
  },
  simulator: {
    enabled: process.env.SIMULATOR_ENABLED !== "false",
    // The brief requires at least one ball every 3 seconds: 3 s is the slowest allowed.
    intervalMs: intFromEnv("SIM_INTERVAL_MS", 3000),
    demoOvers: intFromEnv("DEMO_OVERS", 5),
    // At most 3 s too, so the "a ball at least every 3 s" rule holds across games.
    gapBetweenGamesMs: intFromEnv("SIM_GAP_MS", 3000),
    // An admin pause ends on its own after this long, so the demo never stays stopped.
    autoResumeMs: intFromEnv("SIM_AUTO_RESUME_MS", 5 * 60_000),
    // How often a server that is not leading tries to take over. A new leader keeps the beat
    // from the last stored ball, so a failover adds at most about one retry to the gap.
    lockRetryMs: intFromEnv("SIM_LOCK_RETRY_MS", 1000),
  },
} as const;
