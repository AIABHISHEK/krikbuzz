import { pool, type Db } from "../db.js";

export interface PushSubscriptionRow {
  id: string;
  match_id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface SubscriptionInput {
  matchId: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * Saves a browser's subscription to a match. The same browser again (same endpoint)
 * updates its keys and owner instead of adding a row. Returns whether it was new.
 */
export async function saveSubscription(input: SubscriptionInput, db: Db = pool): Promise<boolean> {
  const { rows } = await db.query<{ created: boolean }>(
    `INSERT INTO push_subscriptions (match_id, user_id, endpoint, p256dh, auth)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (match_id, endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth
     RETURNING (xmax = 0) AS created`,
    [input.matchId, input.userId, input.endpoint, input.p256dh, input.auth],
  );
  return rows[0]!.created;
}

/** Removes a fan's subscription of this browser: to one match, or (no match) to all of them. */
export async function deleteSubscription(
  { userId, endpoint, matchId }: { userId: string; endpoint: string; matchId?: string },
  db: Db = pool,
): Promise<number> {
  const { rowCount } = await db.query(
    matchId === undefined
      ? "DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2"
      : "DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2 AND match_id = $3",
    matchId === undefined ? [userId, endpoint] : [userId, endpoint, matchId],
  );
  return rowCount ?? 0;
}

export async function subscriptionsOf(matchId: string, db: Db = pool): Promise<PushSubscriptionRow[]> {
  const { rows } = await db.query<PushSubscriptionRow>(
    "SELECT id::text, match_id, user_id, endpoint, p256dh, auth FROM push_subscriptions WHERE match_id = $1 ORDER BY id",
    [matchId],
  );
  return rows;
}

/** A subscription the push service says is gone (404 or 410). */
export async function deleteSubscriptionById(id: string, db: Db = pool): Promise<void> {
  await db.query("DELETE FROM push_subscriptions WHERE id = $1", [id]);
}
