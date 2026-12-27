import { pool, type Db } from "../db.js";

export type SummarySource = "ai" | "template";

interface SummaryRow {
  match_id: string;
  game_no: number;
  innings: 1 | 2;
  summary: string;
  highlights: string[];
  source: SummarySource;
  created_at: Date;
}

/** One innings summary as clients see it, over REST and the WebSocket. */
export interface SummaryMessage {
  type: "summary";
  matchId: string;
  game: number;
  innings: 1 | 2;
  summary: string;
  highlights: [string, string, string];
  source: SummarySource;
  createdAt: string;
}

const COLUMNS = "match_id, game_no, innings, summary, highlights, source, created_at";

function toMessage(row: SummaryRow): SummaryMessage {
  return {
    type: "summary",
    matchId: row.match_id,
    game: row.game_no,
    innings: row.innings,
    summary: row.summary,
    highlights: row.highlights as [string, string, string],
    source: row.source,
    createdAt: row.created_at.toISOString(),
  };
}

export interface SummaryInput {
  matchId: string;
  game: number;
  innings: 1 | 2;
  summary: string;
  highlights: readonly [string, string, string];
  source: SummarySource;
}

/** Stores an innings' summary. Returns null if the innings already has one (the first one wins). */
export async function insertSummary(input: SummaryInput, db: Db = pool): Promise<SummaryMessage | null> {
  const { rows } = await db.query<SummaryRow>(
    `INSERT INTO innings_summaries (match_id, game_no, innings, summary, highlights, source)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     ON CONFLICT (match_id, game_no, innings) DO NOTHING
     RETURNING ${COLUMNS}`,
    [input.matchId, input.game, input.innings, input.summary, JSON.stringify(input.highlights), input.source],
  );
  return rows[0] ? toMessage(rows[0]) : null;
}

export async function hasSummary(matchId: string, game: number, innings: 1 | 2, db: Db = pool): Promise<boolean> {
  const { rowCount } = await db.query(
    "SELECT 1 FROM innings_summaries WHERE match_id = $1 AND game_no = $2 AND innings = $3",
    [matchId, game, innings],
  );
  return (rowCount ?? 0) > 0;
}

/** A game's summaries, 1st innings first. */
export async function summariesOf(matchId: string, game: number, db: Db = pool): Promise<SummaryMessage[]> {
  const { rows } = await db.query<SummaryRow>(
    `SELECT ${COLUMNS} FROM innings_summaries WHERE match_id = $1 AND game_no = $2 ORDER BY innings`,
    [matchId, game],
  );
  return rows.map(toMessage);
}
