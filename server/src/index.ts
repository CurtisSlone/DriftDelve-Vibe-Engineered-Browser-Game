import { createServer } from "node:http";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { getRequestListener } from "@hono/node-server";
import { Server } from "@colyseus/core";
import { Hono } from "hono";
import { DungeonRoom } from "./rooms/DungeonRoom.js";

// Load the repo-root .env (PORT, DATABASE_URL, …). Node ≥20.12 built-in — no dependency.
// cwd is server/ for both `pnpm --filter server dev` and `start`, so ../.env is the root file.
try {
  process.loadEnvFile("../.env");
} catch {
  // No .env (e.g. production with real env vars set) — fall back to the actual environment.
}

// --- Hono: plain HTTP (health now, REST/auth later) ------------------------
const app = new Hono();
app.get("/api/health", (c) => c.json({ status: "ok" }));

// --- One HTTP server, two protocols ----------------------------------------
// Hono answers normal HTTP requests; Colyseus attaches its WebSocket transport to the
// SAME Node server, so the realtime game and the REST API share one port. The Colyseus
// server is authoritative — it owns the dungeon; clients connect and render what it sends.
const httpServer = createServer(getRequestListener(app.fetch));

const gameServer = new Server({
  transport: new WebSocketTransport({ server: httpServer }),
});
gameServer.define("drift", DungeonRoom);

const port = Number(process.env.PORT ?? 3000);
gameServer.listen(port).then(() => {
  console.log(
    `Driftdelve server on http://localhost:${port}  (Hono /api/health · Colyseus ws "drift")`,
  );
});
