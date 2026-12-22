import { pool, type Db } from "../db.js";

export type MatchStatus = "scheduled" | "live" | "completed";

export interface MatchRow {
  id: string;
  title: string;
  team_a: string;
  team_b: string;
  status: MatchStatus;
  overs_per_innings: number;
  current_game: number;
  created_at: Date;
}

const COLUMNS = "id, title, team_a, team_b, status, overs_per_innings, current_game, created_at";

/** Creates the match if missing. An existing row is left as it is (it is the source of truth). */
export async function ensureMatch(input: {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  oversPerInnings: number;
}, db: Db = pool): Promise<MatchRow> {
  await db.query(
    `INSERT INTO matches (id, title, team_a, team_b, overs_per_innings, status)
     VALUES ($1, $2, $3, $4, $5, 'live') ON CONFLICT (id) DO NOTHING`,
    [input.id, input.title, input.teamA, input.teamB, input.oversPerInnings],
  );
  return (await findMatch(input.id, db))!;
}

export async function findMatch(id: string, db: Db = pool): Promise<MatchRow | null> {
  const { rows } = await db.query<MatchRow>(`SELECT ${COLUMNS} FROM matches WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

export async function setMatchStatus(id: string, status: MatchStatus, db: Db = pool): Promise<void> {
  await db.query("UPDATE matches SET status = $2 WHERE id = $1", [id, status]);
}

/** Moves the match to its next game and marks it live. Returns the new game number. */
export async function startNextGame(id: string, db: Db = pool): Promise<number> {
  const { rows } = await db.query<{ current_game: number }>(
    "UPDATE matches SET current_game = current_game + 1, status = 'live' WHERE id = $1 RETURNING current_game",
    [id],
  );
  return rows[0]!.current_game;
}

export async function listMatches(db: Db = pool): Promise<MatchRow[]> {
  const { rows } = await db.query<MatchRow>(`SELECT ${COLUMNS} FROM matches ORDER BY created_at DESC, id`);
  return rows;
}

/** A match as clients receive it. */
export interface MatchDto {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  status: MatchStatus;
  oversPerInnings: number;
  currentGame: number;
}

export function toMatchDto(row: MatchRow): MatchDto {
  return {
    id: row.id,
    title: row.title,
    teamA: row.team_a,
    teamB: row.team_b,
    status: row.status,
    oversPerInnings: row.overs_per_innings,
    currentGame: row.current_game,
  };
}
