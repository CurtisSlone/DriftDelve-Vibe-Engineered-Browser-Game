# Driftdelve

A 2-player co-op browser dungeon crawler where **the dungeon doesn't hold still.** Anything that leaves
your view re-rolls — walk back the way you came and the corridors aren't where you left them.

![Driftdelve gameplay](docs/screenshots/gameplay-1.png)

> ⚠️ Work in progress — the core loop, co-op, and the drifting dungeon all work; win/lose progression
> (stairs down, escaping floor 3) is still being built. It's very much playable.

## The hook

The world is a grid of rooms. A room stays put **only while a player is looking at it** (its viewport,
plus a one-room margin). The instant it leaves *every* player's view it's forgotten, and the next time
it's seen it's regenerated — a different room type, different contents, even different **walls**. The maze
itself reshuffles behind you.

The co-op twist: stability is the **union of both players' views**. One of you can pin a corridor by
watching it while the other loops back. Sightlines are the resource.

It never softlocks: the layout is always a connected maze (a spanning tree guarantees every room is
reachable), and walls only ever change while they're off-screen — so geometry never pops in front of you.

## Play

```bash
pnpm install
pnpm dev          # client → http://localhost:5173 ,  server → http://localhost:3000
```

Open **http://localhost:5173**. For co-op, open a **second browser tab** to the same URL — you share one
world and one heart pool.

- **Move:** `WASD` or arrow keys
- **Throw:** `Space` (a thrown blade kills a monster, +1 score)
- **Skulls** chase you, **flames** sit and burn — both are solid and cost a heart on contact (then a brief
  grace window). **Potions** heal and score. Lose all 3 shared hearts and the run resets with a fresh dungeon.

(That's it to play. Postgres in `docker-compose.yml` is wired for future saves but **not needed** to run.)

## How it works

**The server owns the entire game; the client only renders it.** Movement, collision, monsters, projectiles,
the drifting map, scoring — all computed on the authoritative [Colyseus](https://colyseus.io) server. The
browser sends *intents* ("these keys are down") and draws whatever state the server broadcasts. No client
can teleport, cheat a score, or peek at an unseen room.

- **`web/`** — the client: [Excalibur.js](https://excalibur.dev) + Vite + TypeScript, with a plain
  DOM + Tailwind HUD (no React in the game loop).
- **`server/`** — the authoritative game server: Colyseus rooms + `@colyseus/schema` state, with Hono
  serving a `/api/health` endpoint on the same port.
- **`server/src/sim/`** — the simulation as **pure, unit-tested functions** (movement, collision, monster
  steering, the maze generator, the difficulty director). The room composes them on a fixed tick; the
  client renders the result.

More detail: [`docs/architecture.md`](docs/architecture.md) and [`docs/game-design.md`](docs/game-design.md).

## Develop

```bash
pnpm dev                    # run client + server together
pnpm --filter server test   # the simulation unit tests
pnpm build                  # production build of both packages
pnpm typecheck              # typecheck everything
```

Requirements: **Node ≥ 20** and **pnpm**. (Built with Node 24 / pnpm 11.)

```
web/      Excalibur client (renders the server's state)
server/   Colyseus authoritative server + pure sim functions + tests
assets/   Kenney Tiny Dungeon source art (CC0)
docs/     architecture + game-design notes, screenshots
```

## Credits & license

- **Art:** [Kenney *Tiny Dungeon*](https://kenney.nl/assets/tiny-dungeon) — **CC0** (public domain). See
  `assets/kenney_tinyDungeon/License.txt`.
- **Code:** add your own `LICENSE` (MIT is a good default for an open repo). The code here is original.

Built as the worked example for the **[ExcaliburJS Vibe Companion](https://github.com/CurtisSlone/ExcaliburJS-Vibe-Companion)**
— a free, reusable library of patterns for building tested, server-authoritative browser games. The room,
core loop, collision, state-machine, input, procedural-generation, and difficulty-director patterns in that
repo were harvested from this build.
