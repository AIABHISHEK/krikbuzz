import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp, trustProxyValue } from "../../src/app.js";

function fakeBuild() {
  const dist = mkdtempSync(join(tmpdir(), "web-dist-"));
  mkdirSync(join(dist, "assets"));
  writeFileSync(join(dist, "index.html"), "<!doctype html><title>Krikbuzz Live</title>");
  writeFileSync(join(dist, "sw.js"), "self.x = 1;");
  writeFileSync(join(dist, "assets", "index-abc123.js"), "console.log(1)");
  return dist;
}

describe("serving the web app", () => {
  const app = createApp({ webDist: fakeBuild() });

  it("serves index.html for the app's pages", async () => {
    for (const path of ["/", "/match/demo", "/login"]) {
      const res = await request(app).get(path).set("Accept", "text/html");
      expect(res.status, path).toBe(200);
      expect(res.text).toContain("<title>Krikbuzz Live</title>");
      expect(res.headers["cache-control"]).toBe("no-cache");
    }
  });

  it("serves hashed assets for a year and other files fresh", async () => {
    const asset = await request(app).get("/assets/index-abc123.js");
    expect(asset.status).toBe(200);
    expect(asset.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    const sw = await request(app).get("/sw.js");
    expect(sw.text).toBe("self.x = 1;");
    expect(sw.headers["cache-control"]).toBe("public, max-age=0");
    // A missing asset is a 404, never the app page.
    expect((await request(app).get("/assets/gone.js").set("Accept", "text/html")).status).toBe(404);
  });

  it("never answers the API or the socket path with the app", async () => {
    const api = await request(app).get("/api/nope").set("Accept", "text/html");
    expect(api.status).toBe(404);
    expect(api.body).toEqual({ error: "Not found" });
    expect((await request(app).get("/ws").set("Accept", "text/html")).body).toEqual({ error: "Not found" });
    expect((await request(app).get("/api/health")).body).toEqual({ status: "ok" });
  });

  it("is off without a build", async () => {
    const none = createApp({ webDist: "" });
    expect((await request(none).get("/").set("Accept", "text/html")).body).toEqual({ error: "Not found" });
    const empty = createApp({ webDist: mkdtempSync(join(tmpdir(), "web-empty-")) });
    expect((await request(empty).get("/").set("Accept", "text/html")).status).toBe(404);
  });
});

describe("trust proxy", () => {
  it("parses the setting", () => {
    expect(trustProxyValue("")).toBe(false);
    expect(trustProxyValue("1")).toBe(1);
    expect(trustProxyValue("true")).toBe(true);
    expect(trustProxyValue("loopback")).toBe("loopback");
  });

  it("uses the forwarded address only when told to", async () => {
    const probe = (trustProxy: string) => {
      const app = createApp({ trustProxy, webDist: "" });
      const outer = express();
      outer.get("/ip", (req, res) => res.json({ ip: req.ip }));
      // Same settings as the real app.
      outer.set("trust proxy", app.get("trust proxy"));
      return request(outer).get("/ip").set("X-Forwarded-For", "203.0.113.7");
    };
    expect((await probe("1")).body.ip).toBe("203.0.113.7");
    expect((await probe("")).body.ip).not.toBe("203.0.113.7");
  });
});
