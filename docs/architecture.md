# Architecture

> Living doc, generated from the real code. Updated at the end of each build stage.
> **As of the drift mechanic (Slice 1):** the world is now a server-owned **chunk grid** (7×5) with a
> follow-camera; chunks **re-roll their archetype when they leave every player's viewport and are re-seen**
> — the signature mechanic. Sprites/floor from Stage 4 still apply. The dungeon-master AI picker and
> chunk-driven content are the next slices. See [game-design.md](game-design.md).

## The shape

Driftdelve is a pnpm monorepo with two packages and a database, started by one `pnpm dev`.

```mermaid
flowchart LR
  subgraph browser["Browser (the client — renders only)"]
    EX["Excalibur.js Engine<br/>canvas #game"]
    HUD["DOM + Tailwind HUD<br/>#hud (no React)"]
    NET["net.ts<br/>colyseus.js client"]
    EX --- HUD
    EX --- NET
  end

  subgraph server["server/ — the authoritative game server (owns the dungeon)"]
    HONO["Hono<br/>GET /api/health"]
    COL["Colyseus Server<br/>room: 'drift' (DungeonRoom)"]
    STATE["DungeonState<br/>@colyseus/schema"]
    COL --- STATE
  end

  DB[("PostgreSQL 16<br/>(Docker — idle until Stage 5)")]

  NET -- "WebSocket (join intents, state sync)" --> COL
  browser -- "HTTP /api (Vite proxy in dev)" --> HONO
  server -. "Drizzle (Stage 5)" .-> DB
```

One Node HTTP server backs both protocols: Hono answers HTTP, Colyseus attaches its
WebSocket transport to the **same** server, so REST and realtime share port `3000`
([server/src/index.ts](../server/src/index.ts)).

## Packages

| Path | Stack | Role |
|---|---|---|
| [web/](../web/) | Excalibur.js · Vite · TypeScript · Tailwind (HUD) | The client. Renders the canvas; holds **no** dungeon state. |
| [server/](../server/) | Colyseus · @colyseus/schema · Hono · TypeScript | The authoritative server. Owns dungeon state; clients render what it sends. |
| (root) | PostgreSQL 16 in Docker (`docker-compose.yml`) | Players/saves/scores — wired but unused until Stage 5. |

### Key files

- [web/src/main.ts](../web/src/main.ts) — boots the Excalibur `Engine`, loads the Kenney sprite sheet,
  draws the tiled dungeon floor + sprites, captures input, and renders players/hazards/pickups from server
  state. **Presentation only** — none of this is authoritative.
- [web/public/tiles/tilemap_packed.png](../web/public/tiles/) — Kenney *Tiny Dungeon* packed sheet (CC0,
  license alongside). One sheet, sprites pulled by grid coordinate; the floor is an Excalibur `TileMap`.
- [web/src/net.ts](../web/src/net.ts) — the **only** place the client talks to the server.
- [server/src/index.ts](../server/src/index.ts) — Hono `/api/health` + Colyseus server on one port.
- [server/src/rooms/DungeonRoom.ts](../server/src/rooms/DungeonRoom.ts) — the `drift` room and its
  synced `DungeonState` (a `MapSchema` of players, `maxClients = 2` per the co-op spec). Accepts `input`
  intents and runs a 60Hz simulation tick.
- [server/src/sim/movement.ts](../server/src/sim/movement.ts) — `stepPosition()`, the pure, deterministic
  movement function the room calls each tick. Unit-tested in `movement.test.ts` (no Colyseus, just math).
- [server/src/sim/collision.ts](../server/src/sim/collision.ts) — `aabbOverlap()`, the pure hit test for
  hazards and pickups. Unit-tested in `collision.test.ts`. The room composes move-then-test each tick.
- [server/src/sim/monster.ts](../server/src/sim/monster.ts) — `nearestWithin()` + `towards()`, the pure
  steering math for monster wander/chase (`monster.test.ts`).
- [server/src/sim/chunks.ts](../server/src/sim/chunks.ts) — the drift world: chunk grid, `worldToChunk`,
  and `viewportChunkKeys` (which chunks a viewport keeps stable). Unit-tested in `chunks.test.ts`. The room's
  `updateDrift` uses it to re-roll chunks that leave and return.

### The movement loop (Stage 3)

```
client: read WASD/arrows ──"input" intent──▶ server: store latest input per player
                                                      │  60Hz tick: stepPosition(pos, input, dt)
client: render Actor per player ◀──state sync── server: update Player.x/y, auto-broadcast
```

The keypress never moves anything directly — it asks the server, which moves the player and tells **both**
clients. Client-side prediction/rollback (hiding latency) is intentionally out of scope (Premium netcode).

## The load-bearing rule

**The server owns the truth.** The browser never authors dungeon state — it sends intents over the
WebSocket and renders the state the server broadcasts. This is why the dungeon lives in `DungeonRoom`,
not in the client: no client-side peeking at unseen chunks (CLAUDE.md, "The server owns the dungeon").

## Run it locally

```bash
cp .env.example .env      # then edit .env
pnpm install
pnpm db:up                # Postgres in Docker (optional until Stage 5)
pnpm dev                  # client on :5173, game server on :3000
```

- Game: <http://localhost:5173>
- Health: <http://localhost:3000/api/health> → `{"status":"ok"}` (also proxied at `:5173/api/health`)

## Versions pinned (and why)

Colyseus **server** is at 0.17, but the **client** (`colyseus.js`) only publishes up to 0.16 — so we
pin the matched, stable **0.16** line across server and client (`@colyseus/core`,
`@colyseus/ws-transport`, `@colyseus/schema@^3`, `colyseus.js@^0.16`) to avoid a protocol mismatch.
We depend on `@colyseus/core` directly rather than the `colyseus` meta-package, because that package
lists every transport (including a git-based uWebSockets one we don't use) as a peer dependency.
