import { defineConfig, minimal2023Preset } from "@vite-pwa/assets-generator/config";

// Icons for the web app manifest, generated from one SVG: npm run icons -w web.
// Padding around the maskable and Apple icons is the icon's own green, not white.
const green = "#1a6641";
export default defineConfig({
  preset: {
    ...minimal2023Preset,
    maskable: { ...minimal2023Preset.maskable, resizeOptions: { background: green } },
    apple: { ...minimal2023Preset.apple, resizeOptions: { background: green } },
  },
  images: ["public/icon.svg"],
});
