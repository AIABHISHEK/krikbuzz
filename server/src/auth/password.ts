import bcrypt from "bcryptjs";
import { config } from "../config.js";

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, config.bcryptRounds);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

// Compared against when the email does not exist, so a login for an unknown
// email takes about as long as one with a wrong password.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", config.bcryptRounds);

export async function burnPasswordCheck(plain: string): Promise<false> {
  await bcrypt.compare(plain, DUMMY_HASH);
  return false;
}
