-- Up Migration

-- Wicket alerts: one Web Push subscription per browser per match, owned by a signed-in fan.
CREATE TABLE push_subscriptions (
  id         bigserial PRIMARY KEY,
  match_id   text NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  endpoint   text NOT NULL CHECK (endpoint LIKE 'https://%' AND length(endpoint) <= 1000),
  p256dh     text NOT NULL,
  auth       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (match_id, endpoint)
);
CREATE INDEX push_subscriptions_user_idx ON push_subscriptions (user_id);

-- Down Migration

DROP TABLE IF EXISTS push_subscriptions;
