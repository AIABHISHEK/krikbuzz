import { existsSync } from "node:fs";
import { join } from "node:path";
import express, { Router } from "express";

/**
 * Serves the built web app (web/dist) on the API's origin: the socket, service worker
 * and push all need one origin. Every other page gets index.html (the app routes it);
 * /api and /ws never do. Returns null when the folder has no build.
 */
export function webApp(dist: string): Router | null {
  const index = join(dist, "index.html");
  if (!dist || !existsSync(index)) return null;
  const router = Router();
  // Vite puts a content hash in every file name under assets/, so they never change.
  router.use("/assets", express.static(join(dist, "assets"), { immutable: true, maxAge: "1y", fallthrough: false }));
  // Everything else (index.html, sw.js, the manifest, icons) is checked again on each load.
  router.use(express.static(dist, { index: false, maxAge: 0 }));
  router.get(/^(?!\/api(?:\/|$)|\/ws(?:\/|$)).*/, (req, res, next) => {
    if (!req.accepts("html")) return next();
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(index);
  });
  return router;
}
