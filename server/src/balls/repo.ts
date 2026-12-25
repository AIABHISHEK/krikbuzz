import type { PoolClient } from "pg";
import { pool, type Db } from "../db.js";
import { settleOver } from "../predictions/repo.js";
import type { Ball } from "../scoring/types.js";

/** A stored delivery as sent to clients. */
export interface BallRow extends Ball {
  match_id: string;
  game_no: number;
  created_at: Date;
}

const COLUMNS = `match_id, seq, game_no, innings, over_no, ball_in_over, batting_team, batter, non_striker,
  bowler, runs_bat, extras_type, extras_runs, is_legal, wicket_kind, wicket_player, created_at`;

/**
 * Stores a delivery with the next seq for the match. The match row is locked for the
 * transaction, so concurrent writers can never produce duplicate or skipped seqs.
 *
 * Pass `client` to write on a specific connection (the simulator passes its lock
 * connection, so a leader that lost its lock cannot write). Without it, a pool
 * connection is borrowed for the transaction.
 *
 * `endsOver`: this ball finishes its over (6th legal ball, or the innings or game ends).
 * The over's predictions are then scored in the same transaction, so exactly once.
 */
export async function insertNextBall(
  matchId: string,
  gameNo: number,
  ball: Omit<Ball, "seq">,
  client?: PoolClient,
  { endsOver = false }: { endsOver?: boolean } = {},
): Promise<BallRow> {
  if (client) return insertInTransaction(client, matchId, gameNo, ball, endsOver);
  const borrowed = await pool.connect();
  try {
    return await insertInTransaction(borrowed, matchId, gameNo, ball, endsOver);
  } finally {
    borrowed.release();
  }
}

async function insertInTransaction(
  client: PoolClient,
  matchId: string,
  gameNo: number,
  ball: Omit<Ball, "seq">,
  endsOver: boolean,
): Promise<BallRow> {
  try {
    await client.query("BEGIN");
    await client.query("SELECT 1 FROM matches WHERE id = $1 FOR UPDATE", [matchId]);
    const { rows } = await client.query<BallRow>(
      `INSERT INTO balls (match_id, seq, game_no, innings, over_no, ball_in_over, batting_team, batter,
         non_striker, bowler, runs_bat, extras_type, extras_runs, is_legal, wicket_kind, wicket_player)
       SELECT $1, COALESCE(MAX(seq), 0) + 1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15
       FROM balls WHERE match_id = $1
       RETURNING ${COLUMNS}`,
      [
        matchId,
        gameNo,
        ball.innings,
        ball.over_no,
        ball.ball_in_over,
        ball.batting_team,
        ball.batter,
        ball.non_striker,
        ball.bowler,
        ball.runs_bat,
        ball.extras_type,
        ball.extras_runs,
        ball.is_legal,
        ball.wicket_kind,
        ball.wicket_player,
      ],
    );
    if (endsOver) await settleOver(client, matchId, gameNo, ball.innings, ball.over_no);
    await client.query("COMMIT");
    return rows[0]!;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  }
}

/** All deliveries of one game, in seq order. */
export async function ballsOfGame(matchId: string, gameNo: number, db: Db = pool) {
  const { rows } = await db.query<BallRow>(
    `SELECT ${COLUMNS} FROM balls WHERE match_id = $1 AND game_no = $2 ORDER BY seq`,
    [matchId, gameNo],
  );
  return rows;
}

/** seq is a Postgres integer, so a `since` above this can never match a ball. */
export const MAX_SEQ = 2_147_483_647;

/** Most balls one `GET /balls?since=` call returns; clients page on with the last seq. */
export const MAX_BALLS_PER_PAGE = 1000;

/** Deliveries after `since`, in seq order, at most `limit` of them; only game `gameNo` if given. */
export async function ballsSince(matchId: string, since: number, limit: number, gameNo?: number, db: Db = pool) {
  const { rows } = await db.query<BallRow>(
    `SELECT ${COLUMNS} FROM balls
     WHERE match_id = $1 AND seq > $2 AND ($4::int IS NULL OR game_no = $4)
     ORDER BY seq LIMIT $3`,
    [matchId, since, limit, gameNo ?? null],
  );
  return rows;
}

/** Highest seq stored for the match, 0 if none. */
export async function latestSeq(matchId: string, db: Db = pool): Promise<number> {
  const { rows } = await db.query<{ seq: number | null }>("SELECT MAX(seq) AS seq FROM balls WHERE match_id = $1", [
    matchId,
  ]);
  return rows[0]?.seq ?? 0;
}

/** A ball as clients receive it, over REST and (from build 8) the WebSocket alike. */
export type BallMessage = { type: "ball" } & Omit<BallRow, "created_at"> & { created_at: string };

export function toBallMessage(row: BallRow): BallMessage {
  return { type: "ball", ...row, created_at: row.created_at.toISOString() };
}
