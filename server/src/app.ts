import express, { type ErrorRequestHandler, type Express } from "express";
import { authRouter } from "./auth/routes.js";
import { matchesRouter } from "./matches/routes.js";
import { HttpError } from "./http/errors.js";
import { predictionsRouter } from "./predictions/routes.js";

export function createApp(): Express {
  const app = express();

  app.disable("x-powered-by");
  app.use(express.json({ limit: "16kb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use("/api/auth", authRouter);
  app.use("/api/matches", matchesRouter);
  app.use("/api/matches/:id", predictionsRouter);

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
