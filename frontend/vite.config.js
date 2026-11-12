import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In development, /api is forwarded to the FastAPI server on port 8000.
// In production, Firebase Hosting forwards /api to Cloud Run (see firebase.json).
export default defineConfig({
  plugins: [react()],
  build: { chunkSizeWarningLimit: 1000 }, // three.js is large; fine for this app
  server: {
    host: true,
    port: 5173,
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
});
