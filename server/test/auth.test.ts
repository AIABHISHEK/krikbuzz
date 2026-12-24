import express from "express";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { requireAuth, requireRole } from "../src/auth/middleware.js";
import { hashPassword } from "../src/auth/password.js";
import { signToken } from "../src/auth/tokens.js";
import { closeDb } from "../src/db.js";
import { HttpError } from "../src/http/errors.js";
import { upsertUser } from "../src/users/repo.js";

const app = createApp();
const uniqueEmail = () => `fan-${crypto.randomUUID()}@test.dev`;

async function signup(email = uniqueEmail(), password = "password123", name = "Test Fan") {
  return request(app).post("/api/auth/signup").send({ email, password, name });
}

afterAll(() => closeDb());

describe("POST /api/auth/signup", () => {
  it("creates a fan and returns token + user", async () => {
    const email = uniqueEmail();
    const res = await signup(email);
    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe("string");
    expect(res.body.user).toMatchObject({ email, name: "Test Fan", role: "fan" });
    expect(res.body.user.password_hash).toBeUndefined();
  });

  it("ignores a role sent in the body", async () => {
    const res = await request(app)
      .post("/api/auth/signup")
      .send({ email: uniqueEmail(), password: "password123", name: "Sneaky", role: "admin" });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe("fan");
  });

  it("rejects a duplicate email, case-insensitively", async () => {
    const email = uniqueEmail();
    await signup(email);
    const res = await signup(email.toUpperCase());
    expect(res.status).toBe(409);
  });

  it("rejects invalid input with field details", async () => {
    const res = await request(app).post("/api/auth/signup").send({ email: "nope", password: "short" });
    expect(res.status).toBe(400);
    const fields = res.body.details.map((d: { field: string }) => d.field);
    expect(fields).toEqual(expect.arrayContaining(["email", "password", "name"]));
    // Shown to fans next to the field, so they must say what to do.
    expect(res.body.details).toEqual(
      expect.arrayContaining([
        { field: "email", message: "Enter a valid email address" },
        { field: "password", message: "Use at least 8 characters" },
        { field: "name", message: "Enter a display name" },
      ]),
    );
  });
});

describe("POST /api/auth/login", () => {
  it("returns token + user for valid credentials", async () => {
    const email = uniqueEmail();
    await signup(email);
    const res = await request(app).post("/api/auth/login").send({ email, password: "password123" });
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe("string");
    expect(res.body.user).toMatchObject({ email, role: "fan" });
  });

  it("rejects a wrong password and an unknown email the same way", async () => {
    const email = uniqueEmail();
    await signup(email);
    const wrong = await request(app).post("/api/auth/login").send({ email, password: "wrong-password" });
    const unknown = await request(app).post("/api/auth/login").send({ email: uniqueEmail(), password: "password123" });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
  });
});

describe("GET /api/auth/me", () => {
  it("returns the user for a valid Bearer token", async () => {
    const { body } = await signup();
    const res = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${body.token}`);
    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(body.user.id);
  });

  it("rejects a missing, malformed or tampered token", async () => {
    const { body } = await signup();
    const tampered = body.token.slice(0, -2) + (body.token.endsWith("aa") ? "bb" : "aa");
    for (const auth of [undefined, "Token abc", "Bearer not-a-jwt", `Bearer ${tampered}`]) {
      const req = request(app).get("/api/auth/me");
      const res = auth ? await req.set("Authorization", auth) : await req;
      expect(res.status).toBe(401);
    }
  });
});

describe("requireRole('admin')", () => {
  // A throwaway app, so the role check is tested without depending on later admin routes.
  const adminApp = express();
  adminApp.get("/admin-only", requireAuth, requireRole("admin"), (_req, res) => {
    res.json({ ok: true });
  });
  adminApp.use(((err, _req, res, _next) => {
    res.status(err instanceof HttpError ? err.status : 500).json({ error: err.message });
  }) as express.ErrorRequestHandler);

  it("blocks a fan with 403", async () => {
    const { body } = await signup();
    const res = await request(adminApp).get("/admin-only").set("Authorization", `Bearer ${body.token}`);
    expect(res.status).toBe(403);
  });

  it("allows an admin", async () => {
    const admin = await upsertUser({
      email: uniqueEmail(),
      name: "Admin",
      passwordHash: await hashPassword("password123"),
      role: "admin",
    });
    const res = await request(adminApp)
      .get("/admin-only")
      .set("Authorization", `Bearer ${await signToken(admin)}`);
    expect(res.status).toBe(200);
  });

  it("uses the role from the database, not the token", async () => {
    const { body } = await signup();
    // Forge a token whose payload claims admin for a fan: the DB role still wins.
    const forged = await signToken({ ...body.user, role: "admin" });
    const res = await request(adminApp).get("/admin-only").set("Authorization", `Bearer ${forged}`);
    expect(res.status).toBe(403);
  });
});
