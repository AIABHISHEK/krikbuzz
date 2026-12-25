import { pool, type Db } from "../db.js";

export interface ChatRow {
  id: string;
  match_id: string;
  user_id: string;
  name: string;
  text: string;
  created_at: Date;
}

/** A chat message as clients see it, over REST and the WebSocket. */
export interface ChatMessage {
  type: "chat";
  id: number;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
}

export const MAX_MESSAGES_PER_PAGE = 50;

export function toChatMessage(row: ChatRow): ChatMessage {
  return {
    type: "chat",
    id: Number(row.id),
    matchId: row.match_id,
    userId: row.user_id,
    name: row.name,
    text: row.text,
    createdAt: row.created_at.toISOString(),
  };
}

export async function insertMessage(matchId: string, userId: string, text: string, db: Db = pool) {
  const { rows } = await db.query<ChatRow>(
    `WITH m AS (
       INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3)
       RETURNING id, match_id, user_id, text, created_at
     )
     SELECT m.*, u.name FROM m JOIN users u ON u.id = m.user_id`,
    [matchId, userId, text],
  );
  return rows[0]!;
}

/** The newest messages, or (with `after`) the ones after that id; oldest first either way. */
export async function messagesOf(matchId: string, after: number | undefined, limit: number, db: Db = pool) {
  const { rows } = await db.query<ChatRow>(
    after === undefined
      ? `SELECT * FROM (
           SELECT c.id, c.match_id, c.user_id, u.name, c.text, c.created_at
           FROM chat_messages c JOIN users u ON u.id = c.user_id
           WHERE c.match_id = $1 ORDER BY c.id DESC LIMIT $2
         ) latest ORDER BY id`
      : `SELECT c.id, c.match_id, c.user_id, u.name, c.text, c.created_at
         FROM chat_messages c JOIN users u ON u.id = c.user_id
         WHERE c.match_id = $1 AND c.id > $3 ORDER BY c.id LIMIT $2`,
    after === undefined ? [matchId, limit] : [matchId, limit, after],
  );
  return rows;
}
