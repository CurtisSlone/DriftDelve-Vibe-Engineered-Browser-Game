import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// The game client. No React — Excalibur owns the canvas, a DOM+Tailwind layer is the HUD.
export default defineConfig({
  plugins: [tailwindcss()],
  // The single source of env truth is the repo-root .env (shared with the server), not web/.
  envDir: "..",
  server: {
    // The Hono health/REST endpoints live on the game server in dev; proxy /api to it.
    // (The Colyseus WebSocket connection is made directly via VITE_COLYSEUS_URL.)
    proxy: { "/api": "http://localhost:3000" },
  },
});
