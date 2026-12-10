import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { refuseBundledKey } from "./vite.auth.ts";

// The isolated style preview frame (plan 2026-12-08, Task 8): its own page, served from its own
// origin by the web image (deploy/web/Caddyfile, :8089). It shares the composition, nothing else.
export default defineConfig({
  root: path.resolve(__dirname, "preview-frame"),
  base: "/",
  plugins: [react(), refuseBundledKey()],
  resolve: {
    alias: {
      "@thoth/remotion-composition": path.resolve(__dirname, "../packages/remotion-composition/src"),
      "@thoth/style-sdk": path.resolve(__dirname, "../packages/style-sdk/src"),
    },
    dedupe: ["react", "react-dom", "remotion", "@remotion/media"],
  },
  build: {
    outDir: path.resolve(__dirname, "dist-frame"),
    emptyOutDir: true,
    // The polyfill would fetch() over http, which connect-src blob: refuses; every browser Studio supports preloads natively.
    modulePreload: { polyfill: false },
  },
});
