-- Up Migration

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  password_hash text NOT NULL,
  name          text NOT NULL,
  role          text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    timestamptz NOT NULL DEFAULT now()
);
-- Emails are unique regardless of case.
CREATE UNIQUE INDEX users_email_lower_key ON users (lower(email));

CREATE TABLE matches (
  id                text PRIMARY KEY,
  title             text NOT NULL,
  team_a            text NOT NULL,
  team_b            text NOT NULL,
  status            text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'live', 'completed')),
  overs_per_innings smallint NOT NULL DEFAULT 20 CHECK (overs_per_innings > 0),
  -- The demo match loops forever. Each loop is a new game; seq keeps increasing across games.
  current_game      integer NOT NULL DEFAULT 1,
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- One row per delivery. (match_id, seq) is the replay key for reconnecting clients.
CREATE TABLE balls (
  match_id      text NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  seq           integer NOT NULL CHECK (seq > 0),
  game_no       integer NOT NULL DEFAULT 1,
  innings       smallint NOT NULL CHECK (innings IN (1, 2)),
  over_no       smallint NOT NULL CHECK (over_no >= 0),       -- 0-based over index
  ball_in_over  smallint NOT NULL CHECK (ball_in_over >= 0),  -- legal balls bowled in this over before this one
  batting_team  text NOT NULL,
  batter        text NOT NULL,
  non_striker   text NOT NULL,
  bowler        text NOT NULL,
  runs_bat      smallint NOT NULL DEFAULT 0 CHECK (runs_bat >= 0),
  extras_type   text CHECK (extras_type IN ('wide', 'noball', 'bye', 'legbye')),
  extras_runs   smallint NOT NULL DEFAULT 0 CHECK (extras_runs >= 0),
  is_legal      boolean NOT NULL,
  wicket_kind   text,
  wicket_player text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq)
);
CREATE INDEX balls_match_game_innings_idx ON balls (match_id, game_no, innings, over_no);

-- One prediction per fan per over, enforced by the unique key.
CREATE TABLE predictions (
  id         bigserial PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  match_id   text NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  game_no    integer NOT NULL DEFAULT 1,
  innings    smallint NOT NULL CHECK (innings IN (1, 2)),
  over_no    smallint NOT NULL CHECK (over_no >= 0),
  bucket     text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points     smallint,  -- NULL until the over is scored
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, match_id, game_no, innings, over_no)
);
CREATE INDEX predictions_over_idx ON predictions (match_id, game_no, innings, over_no);

CREATE TABLE chat_messages (
  id         bigserial PRIMARY KEY,
  match_id   text NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  text       text NOT NULL CHECK (length(text) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_messages_match_idx ON chat_messages (match_id, id DESC);

-- One AI (or template fallback) line per ball.
CREATE TABLE commentary (
  match_id   text NOT NULL,
  seq        integer NOT NULL,
  text       text NOT NULL,
  source     text NOT NULL CHECK (source IN ('ai', 'template')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq),
  FOREIGN KEY (match_id, seq) REFERENCES balls (match_id, seq) ON DELETE CASCADE
);

-- Down Migration

DROP TABLE IF EXISTS commentary;
DROP TABLE IF EXISTS chat_messages;
DROP TABLE IF EXISTS predictions;
DROP TABLE IF EXISTS balls;
DROP TABLE IF EXISTS matches;
DROP TABLE IF EXISTS users;
