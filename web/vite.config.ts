/// <reference types="vitest/config" />
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The API server (npm run dev -w server) listens on 4000. Proxying keeps the browser on
// one origin, so there is no CORS setup and the same relative URLs work in production.
const API_URL = process.env.API_URL ?? "http://localhost:4000";

export default defineConfig({
  plugins: [react()],
  resolve: {
    // The server's scoring engine is pure TypeScript; the web app rebuilds scores with it.
    alias: { "@scoring": fileURLToPath(new URL("../server/src/scoring/index.ts", import.meta.url)) },
  },
  server: {
    proxy: {
      "/api": API_URL,
      "/ws": { target: API_URL, ws: true },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    include: ["test/**/*.test.{ts,tsx}"],
  },
});
