import { Router, type Request } from "express";
import { requireAuth, requireRole } from "../auth/middleware.js";
import { HttpError, parseBody } from "../http/errors.js";
import { findMatch } from "../matches/repo.js";
import { simulatorCommand, type SimulatorCommand, type SimulatorStatus } from "./control.js";

/** A match's simulator controls: here, or on another server reached through Redis. */
export interface SimulatorEndpoint {
  status(): SimulatorStatus | Promise<SimulatorStatus>;
  apply(command: SimulatorCommand): Promise<SimulatorStatus>;
}

export interface SimulatorDeps {
  /** The controls for a match's simulator, or null if this server runs none for it. */
  controlFor: (matchId: string) => SimulatorEndpoint | null;
}

/** Mounted at /api/matches/:id. Admins only, checked on the server. */
export function simulatorRouter(deps: SimulatorDeps): Router {
  const router = Router({ mergeParams: true });

  async function controlOf(req: Request) {
    const match = await findMatch(String((req.params as { id?: string }).id));
    if (!match) throw new HttpError(404, "Match not found");
    const control = deps.controlFor(match.id);
    if (!control) throw new HttpError(404, "This match has no simulator");
    return control;
  }

  router.get("/simulate", requireAuth, requireRole("admin"), async (req, res) => {
    res.json(await (await controlOf(req)).status());
  });

  router.post("/simulate", requireAuth, requireRole("admin"), async (req, res) => {
    const command = parseBody(simulatorCommand, req.body);
    res.json(await (await controlOf(req)).apply(command));
  });

  return router;
}
