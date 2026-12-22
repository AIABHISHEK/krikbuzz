import { pool } from "../db.js";

export type Role = "fan" | "admin";

/** The user shape sent to clients. Never includes the password hash. */
export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

interface UserRow extends PublicUser {
  password_hash: string;
}

const PUBLIC_COLUMNS = "id, email, name, role";

export async function findUserById(id: string): Promise<PublicUser | null> {
  const { rows } = await pool.query<PublicUser>(`SELECT ${PUBLIC_COLUMNS} FROM users WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

export async function findUserByEmailWithHash(email: string): Promise<UserRow | null> {
  const { rows } = await pool.query<UserRow>(
    `SELECT ${PUBLIC_COLUMNS}, password_hash FROM users WHERE lower(email) = lower($1)`,
    [email],
  );
  return rows[0] ?? null;
}

/** Inserts a user. Throws pg error code 23505 if the email is taken. */
export async function insertUser(input: {
  email: string;
  name: string;
  passwordHash: string;
  role: Role;
}): Promise<PublicUser> {
  const { rows } = await pool.query<PublicUser>(
    `INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING ${PUBLIC_COLUMNS}`,
    [input.email, input.name, input.passwordHash, input.role],
  );
  return rows[0]!;
}

/** Creates the user or, if the email exists, updates name, password and role. */
export async function upsertUser(input: {
  email: string;
  name: string;
  passwordHash: string;
  role: Role;
}): Promise<PublicUser> {
  const { rows } = await pool.query<PublicUser>(
    `INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, $3, $4)
     ON CONFLICT ((lower(email))) DO UPDATE
       SET name = EXCLUDED.name, password_hash = EXCLUDED.password_hash, role = EXCLUDED.role
     RETURNING ${PUBLIC_COLUMNS}`,
    [input.email, input.name, input.passwordHash, input.role],
  );
  return rows[0]!;
}
