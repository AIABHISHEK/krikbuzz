import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The web app imports this folder directly (the @scoring alias), so it must stay pure:
// no Node, database or server imports, only its own files.
const dir = new URL("../../src/scoring/", import.meta.url);

describe("scoring module boundary", () => {
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));

  it.each(files)("%s imports only files inside src/scoring", (file) => {
    const source = readFileSync(new URL(file, dir), "utf8");
    const specifiers = [...source.matchAll(/(?:import|export)[^"']*?from\s*["']([^"']+)["']/g)].map((m) => m[1]);
    for (const spec of specifiers) expect(spec, `${file} imports ${spec}`).toMatch(/^\.\/[\w-]+\.js$/);
  });

  it("uses no Node globals", () => {
    for (const file of files) {
      const source = readFileSync(new URL(file, dir), "utf8");
      expect(source, file).not.toMatch(/\b(process|Buffer|require|__dirname)\b/);
    }
  });
});
