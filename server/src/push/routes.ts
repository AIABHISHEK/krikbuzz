import { Router, type Request } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/middleware.js";
import { HttpError, parseBody } from "../http/errors.js";
import { findMatch } from "../matches/repo.js";
import { allowedEndpoint } from "./endpoint.js";
import { deleteSubscription, saveSubscription } from "./repo.js";

export interface PushDeps {
  /** null: wicket alerts are off on this server (no VAPID keys). */
  publicKey: string | null;
  allowedHosts: readonly string[];
}

const OFF = "Wicket alerts are off on this server";
// Keys are base64url from the browser: p256dh is 87 characters, auth 22.
const key = z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/, "Invalid key").max(200);
const endpointField = z.string({ error: "Missing endpoint" }).max(1000, "Endpoint is too long");

const subscribeBody = (hosts: readonly string[]) =>
  z.object({
    subscription: z.object(
      {
        endpoint: endpointField.refine((e) => allowedEndpoint(e, hosts), "Use a browser's push service"),
        keys: z.object({ p256dh: key, auth: key }, { error: "Missing keys" }),
      },
      { error: "Missing subscription" },
    ),
  });
const unsubscribeBody = z.object({ endpoint: endpointField });

const matchIdOf = (req: Request) => String((req.params as { id?: string }).id);

/** `/api/push`: the server's public key, and turning off every alert of this browser (on log out). */
export function pushRouter(deps: PushDeps): Router {
  const router = Router();
  router.get("/key", (_req, res) => {
    if (!deps.publicKey) throw new HttpError(404, OFF);
    res.json({ publicKey: deps.publicKey });
  });
  router.delete("/", requireAuth, async (req, res) => {
    const { endpoint } = parseBody(unsubscribeBody, req.body);
    await deleteSubscription({ userId: req.user!.id, endpoint });
    res.status(204).end();
  });
  return router;
}

/** Mounted at /api/matches/:id: turn wicket alerts on or off for this match, in this browser. */
export function matchPushRouter(deps: PushDeps): Router {
  const router = Router({ mergeParams: true });
  const body = subscribeBody(deps.allowedHosts);

  router.post("/push", requireAuth, async (req, res) => {
    if (!deps.publicKey) throw new HttpError(404, OFF);
    const { subscription } = parseBody(body, req.body);
    const match = await findMatch(matchIdOf(req));
    if (!match) throw new HttpError(404, "Match not found");
    const created = await saveSubscription({
      matchId: match.id,
      userId: req.user!.id,
      endpoint: subscription.endpoint,
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
    });
    res.status(created ? 201 : 200).json({ subscribed: true });
  });

  router.delete("/push", requireAuth, async (req, res) => {
    const { endpoint } = parseBody(unsubscribeBody, req.body);
    await deleteSubscription({ userId: req.user!.id, endpoint, matchId: matchIdOf(req) });
    res.status(204).end();
  });

  return router;
}
