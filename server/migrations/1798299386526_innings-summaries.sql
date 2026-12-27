-- Up Migration

-- One summary per finished innings: a line plus exactly 3 highlights, from the AI or a template.
CREATE TABLE innings_summaries (
  match_id   text NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  game_no    integer NOT NULL,
  innings    smallint NOT NULL CHECK (innings IN (1, 2)),
  summary    text NOT NULL,
  highlights jsonb NOT NULL CHECK (jsonb_typeof(highlights) = 'array' AND jsonb_array_length(highlights) = 3),
  source     text NOT NULL CHECK (source IN ('ai', 'template')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, game_no, innings)
);

-- Down Migration

DROP TABLE IF EXISTS innings_summaries;
