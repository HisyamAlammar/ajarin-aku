import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In development, /api is forwarded to the FastAPI server on port 8000.
// In production, Caddy (deploy/app.caddy) serves the app and forwards /api to the API.
export default defineConfig(({ command }) => ({
  // The web app is served under /app/ (the landing page owns /). In development it stays at /.
  base: command === "build" ? "/app/" : "/",
  plugins: [react()],
  build: { chunkSizeWarningLimit: 1000 }, // three.js is large; fine for this app
  server: {
    host: true,
    port: 5173,
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
}));
