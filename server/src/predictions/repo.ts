import { pool, type Db } from "../db.js";
import { BUCKETS, pointsFor, type Bucket } from "../scoring/index.js";

export interface PredictionRow {
  id: string;
  user_id: string;
  match_id: string;
  game_no: number;
  innings: 1 | 2;
  over_no: number;
  bucket: Bucket;
  points: number | null;
  created_at: Date;
}

const COLUMNS = "id, user_id, match_id, game_no, innings, over_no, bucket, points, created_at";

export function toPredictionDto(row: PredictionRow) {
  return {
    id: String(row.id),
    matchId: row.match_id,
    gameNo: row.game_no,
    innings: row.innings,
    over: row.over_no,
    bucket: row.bucket,
    points: row.points,
    createdAt: row.created_at.toISOString(),
  };
}

export type CreateResult =
  | { kind: "created"; prediction: PredictionRow }
  | { kind: "duplicate"; prediction: PredictionRow }
  | { kind: "locked" }
  | { kind: "noSuchOver" }
  | { kind: "noMatch" };

/**
 * Stores a fan's prediction for an over of the open game, if that over has not started.
 *
 * The match row is locked FOR SHARE while checking and inserting. Storing a ball locks
 * the same row FOR UPDATE, so a prediction and the over's first ball can never interleave:
 * once the first ball is committed, no prediction for that over gets in.
 */
export async function createPrediction(input: {
  userId: string;
  matchId: string;
  innings: 1 | 2;
  over: number;
  bucket: Bucket;
}): Promise<CreateResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: matches } = await client.query<{ game_no: number; overs_per_innings: number }>(
      // Between demo games the finished game is still current; predictions go to the next one.
      `SELECT CASE WHEN status = 'completed' THEN current_game + 1 ELSE current_game END AS game_no,
              overs_per_innings
       FROM matches WHERE id = $1 FOR SHARE`,
      [input.matchId],
    );
    const match = matches[0];
    if (!match) return await rollback(client, { kind: "noMatch" });
    if (input.over >= match.overs_per_innings) return await rollback(client, { kind: "noSuchOver" });

    // Started means a ball exists in this over or any later one (overs are bowled in order).
    const { rowCount: started } = await client.query(
      `SELECT 1 FROM balls
       WHERE match_id = $1 AND game_no = $2 AND (innings, over_no) >= ($3, $4)
       LIMIT 1`,
      [input.matchId, match.game_no, input.innings, input.over],
    );
    if (started) return await rollback(client, { kind: "locked" });

    const { rows: inserted } = await client.query<PredictionRow>(
      `INSERT INTO predictions (user_id, match_id, game_no, innings, over_no, bucket)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, match_id, game_no, innings, over_no) DO NOTHING
       RETURNING ${COLUMNS}`,
      [input.userId, input.matchId, match.game_no, input.innings, input.over, input.bucket],
    );
    if (inserted[0]) {
      await client.query("COMMIT");
      return { kind: "created", prediction: inserted[0] };
    }
    const { rows: existing } = await client.query<PredictionRow>(
      `SELECT ${COLUMNS} FROM predictions
       WHERE user_id = $1 AND match_id = $2 AND game_no = $3 AND innings = $4 AND over_no = $5`,
      [input.userId, input.matchId, match.game_no, input.innings, input.over],
    );
    return await rollback(client, { kind: "duplicate", prediction: existing[0]! });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function rollback<T>(client: Db, result: T): Promise<T> {
  await client.query("ROLLBACK");
  return result;
}

/**
 * Scores every prediction for one over from the runs stored for it. Called inside the
 * transaction that stores the over's last ball, so each over is scored exactly once.
 */
export async function settleOver(
  db: Db,
  matchId: string,
  gameNo: number,
  innings: 1 | 2,
  overNo: number,
): Promise<void> {
  const { rows } = await db.query<{ runs: number }>(
    `SELECT COALESCE(SUM(runs_bat + extras_runs), 0)::int AS runs FROM balls
     WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND over_no = $4`,
    [matchId, gameNo, innings, overNo],
  );
  const runs = rows[0]!.runs;
  // Points per bucket come from the pure scoring rules, so there is one source of truth.
  const [low, mid, high] = BUCKETS.map((bucket) => pointsFor(bucket, runs));
  await db.query(
    `UPDATE predictions
     SET points = CASE bucket WHEN '0-5' THEN $5::smallint WHEN '6-10' THEN $6::smallint ELSE $7::smallint END
     WHERE match_id = $1 AND game_no = $2 AND innings = $3 AND over_no = $4 AND points IS NULL`,
    [matchId, gameNo, innings, overNo, low, mid, high],
  );
}

/** One fan's predictions for a game, in over order. */
export async function predictionsOf(userId: string, matchId: string, gameNo: number, db: Db = pool) {
  const { rows } = await db.query<PredictionRow>(
    `SELECT ${COLUMNS} FROM predictions
     WHERE user_id = $1 AND match_id = $2 AND game_no = $3
     ORDER BY innings, over_no`,
    [userId, matchId, gameNo],
  );
  return rows;
}

export interface BoardRow {
  userId: string;
  name: string;
  rank: number;
  points: number;
  predictions: number;
}

/** Every fan who predicted in a game, ranked by points. Ties share a rank (1, 2, 2, 4). */
export async function leaderboardOf(matchId: string, gameNo: number, db: Db = pool): Promise<BoardRow[]> {
  const { rows } = await db.query<BoardRow>(
    `SELECT u.id AS "userId", u.name,
            RANK() OVER (ORDER BY COALESCE(SUM(p.points), 0) DESC)::int AS rank,
            COALESCE(SUM(p.points), 0)::int AS points,
            COUNT(*)::int AS predictions
     FROM predictions p JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1 AND p.game_no = $2
     GROUP BY u.id, u.name
     ORDER BY points DESC, u.name, u.id`,
    [matchId, gameNo],
  );
  return rows;
}
