import type { RequestHandler } from "express";
import { HttpError } from "../http/errors.js";
import { findUserById, type PublicUser, type Role } from "../users/repo.js";
import { verifyToken } from "./tokens.js";

declare global {
  namespace Express {
    interface Request {
      user?: PublicUser;
    }
  }
}

export function bearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  return scheme?.toLowerCase() === "bearer" && token ? token : null;
}

/**
 * Requires a valid Bearer token. The user (and role) is loaded from the database
 * on every request, so a deleted or demoted user loses access immediately.
 */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const token = bearerToken(req.headers.authorization);
  if (!token) throw new HttpError(401, "Authentication required");

  const userId = await verifyToken(token);
  const user = userId ? await findUserById(userId) : null;
  if (!user) throw new HttpError(401, "Invalid or expired token");

  req.user = user;
  next();
};

/**
 * Like requireAuth, but a missing or invalid token just means "signed out".
 * For public reads that show a little more to a signed-in fan.
 */
export const optionalAuth: RequestHandler = async (req, _res, next) => {
  const token = bearerToken(req.headers.authorization);
  const userId = token ? await verifyToken(token) : null;
  const user = userId ? await findUserById(userId) : null;
  if (user) req.user = user;
  next();
};

/** Use after requireAuth. */
export function requireRole(role: Role): RequestHandler {
  return (req, _res, next) => {
    if (req.user?.role !== role) throw new HttpError(403, "Forbidden");
    next();
  };
}
