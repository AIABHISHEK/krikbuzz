import { pool, type Db } from "../db.js";

export type CommentarySource = "ai" | "template";

interface CommentaryRow {
  match_id: string;
  seq: number;
  text: string;
  source: CommentarySource;
  created_at: Date;
}

/** One ball's commentary as clients see it, over REST and the WebSocket. */
export interface CommentaryMessage {
  type: "commentary";
  matchId: string;
  seq: number;
  text: string;
  source: CommentarySource;
  createdAt: string;
}

/** Most lines one `GET /commentary` call returns; clients page on with the last seq. */
export const MAX_COMMENTARY_PER_PAGE = 1000;

function toMessage(row: CommentaryRow): CommentaryMessage {
  return {
    type: "commentary",
    matchId: row.match_id,
    seq: row.seq,
    text: row.text,
    source: row.source,
    createdAt: row.created_at.toISOString(),
  };
}

/** Stores the line for a ball. Returns null if the ball already has one (the first line wins). */
export async function insertCommentary(
  matchId: string,
  seq: number,
  text: string,
  source: CommentarySource,
  db: Db = pool,
): Promise<CommentaryMessage | null> {
  const { rows } = await db.query<CommentaryRow>(
    `INSERT INTO commentary (match_id, seq, text, source) VALUES ($1, $2, $3, $4)
     ON CONFLICT (match_id, seq) DO NOTHING
     RETURNING match_id, seq, text, source, created_at`,
    [matchId, seq, text, source],
  );
  return rows[0] ? toMessage(rows[0]) : null;
}

/** Lines for balls after `since`, in seq order; only game `gameNo` if given. */
export async function commentarySince(matchId: string, since: number, limit: number, gameNo?: number, db: Db = pool) {
  const { rows } = await db.query<CommentaryRow>(
    `SELECT c.match_id, c.seq, c.text, c.source, c.created_at
     FROM commentary c JOIN balls b ON b.match_id = c.match_id AND b.seq = c.seq
     WHERE c.match_id = $1 AND c.seq > $2 AND ($4::int IS NULL OR b.game_no = $4)
     ORDER BY c.seq LIMIT $3`,
    [matchId, since, limit, gameNo ?? null],
  );
  return rows.map(toMessage);
}
