import { Router } from "express";
import { z } from "zod";
import { HttpError, parseBody } from "../http/errors.js";
import { findUserByEmailWithHash, insertUser } from "../users/repo.js";
import { requireAuth } from "./middleware.js";
import { burnPasswordCheck, hashPassword, verifyPassword } from "./password.js";
import { signToken } from "./tokens.js";

// Messages are shown to fans next to the form field, so they say what to do.
const email = z
  .string({ error: "Enter your email address" })
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: "Enter a valid email address" }));

const signupSchema = z.object({
  email,
  // bcrypt only uses the first 72 bytes of a password.
  password: z
    .string({ error: "Enter a password" })
    .min(8, { error: "Use at least 8 characters" })
    .max(72, { error: "Use at most 72 characters" }),
  name: z
    .string({ error: "Enter a display name" })
    .trim()
    .min(1, { error: "Enter a display name" })
    .max(50, { error: "Use at most 50 characters" }),
});

const loginSchema = z.object({
  email,
  password: z
    .string({ error: "Enter your password" })
    .min(1, { error: "Enter your password" })
    .max(72, { error: "Use at most 72 characters" }),
});

export const authRouter = Router();

authRouter.post("/signup", async (req, res) => {
  // Only the fields in the schema are read, so a "role" in the body is ignored.
  const body = parseBody(signupSchema, req.body);
  const passwordHash = await hashPassword(body.password);

  try {
    const user = await insertUser({ email: body.email, name: body.name, passwordHash, role: "fan" });
    res.status(201).json({ token: await signToken(user), user });
  } catch (err) {
    if ((err as { code?: string }).code === "23505") throw new HttpError(409, "Email already registered");
    throw err;
  }
});

authRouter.post("/login", async (req, res) => {
  const body = parseBody(loginSchema, req.body);
  const row = await findUserByEmailWithHash(body.email);
  const ok = row ? await verifyPassword(body.password, row.password_hash) : await burnPasswordCheck(body.password);
  if (!row || !ok) throw new HttpError(401, "Invalid email or password");

  const { password_hash: _hash, ...user } = row;
  res.json({ token: await signToken(user), user });
});

authRouter.get("/me", requireAuth, (req, res) => {
  res.json({ user: req.user });
});
