import express, { type ErrorRequestHandler, type Express } from "express";
import { GeminiAnswerer } from "./ask/answerer.js";
import { askRouter, type AskDeps } from "./ask/routes.js";
import { AskService } from "./ask/service.js";
import { authRouter } from "./auth/routes.js";
import { createModerator } from "./chat/moderation.js";
import { MemoryRateLimiter } from "./chat/rateLimit.js";
import { chatRouter, type ChatDeps } from "./chat/routes.js";
import { commentaryRouter } from "./commentary/routes.js";
import { config } from "./config.js";
import { matchesRouter } from "./matches/routes.js";
import { HttpError } from "./http/errors.js";
import { webApp } from "./http/web.js";
import { predictionsRouter } from "./predictions/routes.js";
import { matchPushRouter, pushRouter, type PushDeps } from "./push/routes.js";
import { InMemoryChatBus } from "./realtime/chatBus.js";
import { simulatorRouter, type SimulatorDeps } from "./simulator/routes.js";
import { summaryRouter } from "./summary/routes.js";
import { DEMO_TEAMS } from "./simulator/teams.js";

export interface AppDeps {
  chat?: Partial<ChatDeps>;
  ask?: Partial<AskDeps>;
  /** Without it, no match has a simulator on this server (POST /simulate answers 404). */
  simulator?: SimulatorDeps;
  /** Default: from config (off without VAPID keys). */
  push?: PushDeps;
  /** Folder of the built web app to serve; default from config (production only). */
  webDist?: string;
  /** Express "trust proxy"; default from config. */
  trustProxy?: string;
}

/** "1" counts hops, "true" trusts all, anything else is a list of addresses or names. */
export function trustProxyValue(raw: string): boolean | number | string {
  if (raw === "true") return true;
  if (raw === "false" || raw === "") return false;
  return /^\d+$/.test(raw) ? Number(raw) : raw;
}

function chatDeps(given: Partial<ChatDeps> = {}): ChatDeps {
  const { rateLimit, rateWindowMs } = config.chat;
  return {
    moderator: given.moderator ?? createModerator(config.gemini),
    limiter: given.limiter ?? new MemoryRateLimiter(rateLimit, rateWindowMs),
    bus: given.bus ?? new InMemoryChatBus(),
    limitText: given.limitText ?? `${rateLimit} messages every ${rateWindowMs / 1000} seconds`,
  };
}

function askDeps(given: Partial<AskDeps> = {}): AskDeps {
  const { rateLimit, rateWindowMs, aiPerMinute } = config.ask;
  const { apiKey, model, timeoutMs } = config.gemini;
  const minutes = rateWindowMs / 60_000;
  return {
    service:
      given.service ??
      new AskService({
        answerer: apiKey ? new GeminiAnswerer(apiKey, model, timeoutMs) : null,
        roster: DEMO_TEAMS.flatMap((team) => team.players),
        aiPerMinute,
      }),
    limiter: given.limiter ?? new MemoryRateLimiter(rateLimit, rateWindowMs),
    limitText:
      given.limitText ??
      `${rateLimit} ${rateLimit === 1 ? "question" : "questions"} ${minutes === 1 ? "a minute" : `every ${rateWindowMs / 1000} seconds`}`,
  };
}

export function createApp(deps: AppDeps = {}): Express {
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", trustProxyValue(deps.trustProxy ?? config.trustProxy));
  app.use(express.json({ limit: "16kb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  const push = deps.push ?? { publicKey: config.push.publicKey && config.push.privateKey ? config.push.publicKey : null, allowedHosts: config.push.allowedHosts };
  app.use("/api/auth", authRouter);
  app.use("/api/push", pushRouter(push));
  app.use("/api/matches", matchesRouter);
  app.use("/api/matches/:id", predictionsRouter);
  app.use("/api/matches/:id", chatRouter(chatDeps(deps.chat)));
  app.use("/api/matches/:id", commentaryRouter);
  app.use("/api/matches/:id", summaryRouter);
  app.use("/api/matches/:id", askRouter(askDeps(deps.ask)));
  app.use("/api/matches/:id", matchPushRouter(push));
  app.use("/api/matches/:id", simulatorRouter(deps.simulator ?? { controlFor: () => null }));

  const web = webApp(deps.webDist ?? config.webDist);
  if (web) app.use(web);

  // Unknown routes get a JSON 404 instead of Express's HTML page.
  app.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof HttpError) {
      const details = (err as HttpError & { details?: unknown }).details;
      res.status(err.status).json(details ? { error: err.message, details } : { error: err.message });
      return;
    }
    // Errors from Express itself (e.g. malformed JSON body) carry a 4xx status.
    const status = typeof err?.status === "number" ? err.status : 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? "Internal server error" : err.message });
  };
  app.use(errorHandler);

  return app;
}
