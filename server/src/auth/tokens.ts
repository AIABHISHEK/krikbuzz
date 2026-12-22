import { SignJWT, jwtVerify } from "jose";
import { config } from "../config.js";
import type { PublicUser } from "../users/repo.js";

const key = new TextEncoder().encode(config.jwtSecret);
const ALG = "HS256";
const ISSUER = "krikbuzz";

export async function signToken(user: PublicUser): Promise<string> {
  return new SignJWT({ role: user.role })
    .setProtectedHeader({ alg: ALG })
    .setSubject(user.id)
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime(config.jwtExpiresIn)
    .sign(key);
}

/** Returns the user id from a valid token, or null for any invalid or expired token. */
export async function verifyToken(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: [ALG], issuer: ISSUER });
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}
