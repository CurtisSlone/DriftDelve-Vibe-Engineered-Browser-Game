# web — the Driftdelve client

Excalibur.js + Vite + TypeScript. **No React** — Excalibur owns the canvas; the HUD is a plain
DOM + Tailwind overlay (`#hud` in `index.html`). React's reconciliation model fights the game loop, so
it stays out of the game package.

- `src/main.ts` — boots the Excalibur `Engine`, draws the bare scene, connects to the dungeon server.
- `src/net.ts` — the only place the client talks to the Colyseus server. The client holds no dungeon
  state; it renders what the server sends.
- `src/style.css` — Tailwind + the canvas/HUD frame.

Run from the repo root with `pnpm dev` (starts this client on :5173 and the game server on :3000).
