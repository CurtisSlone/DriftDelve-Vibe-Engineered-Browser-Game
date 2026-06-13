import { Client, type Room } from "colyseus.js";

// The browser holds NO authoritative state. It opens a connection to the Colyseus
// server (which owns the dungeon), sends input intents, and renders whatever state the
// server broadcasts back. This module is the only place the client talks to the server.
const endpoint = import.meta.env.VITE_COLYSEUS_URL ?? "ws://localhost:3000";

// What the player is pressing — must match the server's Input shape (server/src/sim/movement.ts).
export interface Input {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

// Join (or create) the shared dungeon room. Returns the Room so the caller can read
// `room.state` for rendering and `room.send("input", …)` to act.
export async function joinDungeon(): Promise<Room> {
  const client = new Client(endpoint);
  return client.joinOrCreate("drift");
}
