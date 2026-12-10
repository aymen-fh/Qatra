import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Same-origin proxy: the refresh cookie is SameSite=Strict and scoped to /api/v1/auth, so the dashboard must be served from the API's origin
// in production (nginx) and proxied in dev.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": { target: process.env.API_URL ?? "http://127.0.0.1:8000", changeOrigin: false }, "/ws": { target: (process.env.API_URL ?? "http://127.0.0.1:8000").replace("http", "ws"), ws: true } } },
  test: { environment: "jsdom", globals: true, setupFiles: ["./src/test-setup.ts"], css: false },
});
