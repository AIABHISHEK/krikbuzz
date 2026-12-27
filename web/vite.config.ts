/// <reference types="vitest/config" />
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// The API server (npm run dev -w server) listens on 4000. Proxying keeps the browser on
// one origin, so there is no CORS setup and the same relative URLs work in production.
const API_URL = process.env.API_URL ?? "http://localhost:4000";

// Installable app with a service worker (production builds only): it keeps the app's own
// files, so the page opens with no network. Match data is saved by the app itself
// (src/live/offline.ts), never served from a cache of API calls.
const pwa = VitePWA({
  registerType: "autoUpdate",
  manifest: {
    name: "Krikbuzz Live",
    short_name: "Krikbuzz",
    description: "Live cricket, ball by ball: scores, predictions and fan chat.",
    lang: "en",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    // From pwa-assets.config.ts (npm run icons -w web).
    icons: [
      { src: "pwa-64x64.png", sizes: "64x64", type: "image/png" },
      { src: "pwa-192x192.png", sizes: "192x192", type: "image/png" },
      { src: "pwa-512x512.png", sizes: "512x512", type: "image/png" },
      { src: "maskable-icon-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  },
  workbox: {
    globPatterns: ["**/*.{js,css,html,svg,png,ico,woff2}"],
    // Every page is the app; the API and the socket always go to the network.
    navigateFallback: "/index.html",
    navigateFallbackDenylist: [/^\/api\//, /^\/ws/],
    // Wicket alerts: shows the server's push messages (public/push-sw.js).
    importScripts: ["push-sw.js"],
  },
});

export default defineConfig({
  plugins: process.env.VITEST ? [react()] : [react(), pwa],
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
