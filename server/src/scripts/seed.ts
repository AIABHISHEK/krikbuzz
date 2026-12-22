// Creates or updates the admin account from ADMIN_EMAIL / ADMIN_PASSWORD.
// Usage: npm run seed
import { hashPassword } from "../auth/password.js";
import { config } from "../config.js";
import { closeDb } from "../db.js";
import { upsertUser } from "../users/repo.js";

async function main() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD ?? "";
  if (!email || !password) throw new Error("Set ADMIN_EMAIL and ADMIN_PASSWORD in .env");
  if (password.length < 8) throw new Error("ADMIN_PASSWORD must be at least 8 characters");
  if (config.isProduction && password.startsWith("change-me")) {
    throw new Error("Refusing to seed the default admin password in production");
  }

  const admin = await upsertUser({ email, name: "Admin", passwordHash: await hashPassword(password), role: "admin" });
  console.log(`Admin ready: ${admin.email} (${admin.id})`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
