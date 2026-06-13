# Game Design — the core loop

> Living doc for the core loop. Generated from the real code; updated as the loop grows.
> The gate is **feel**, not features: a stranger plays 60 seconds and wants another round.
> Fun before features — no new systems until that passes.

## The loop we're building toward

From the spec (CLAUDE.md): **explore a room, grab what you need, pick an exit — knowing the path behind
you is already gone.** Win: reach the stairs down on each floor, escape floor 3. Lose: hearts hit zero.

Stage 3 builds the *kinetic* heart of that — moving through a shared space with a friend — on colored
rectangles, before any of the drift/AI machinery.

## What exists now — the loop is closed ✅

| Piece | State | Where |
|---|---|---|
| **Movement** | ✅ Server-authoritative, 8-direction, smooth (160 px/s) | [server/src/sim/movement.ts](../server/src/sim/movement.ts) |
| **Co-op** | ✅ 2 players in one room, each renders the other live | [server/src/rooms/DungeonRoom.ts](../server/src/rooms/DungeonRoom.ts) |
| **Controls** | ✅ WASD **or** arrow keys | [web/src/main.ts](../web/src/main.ts) |
| **Arena** | ✅ Single 800×450 room, walls clamp the players | `movement.ts` (`ARENA`) |
| **The mechanic** | ✅ Skull monsters **roam, chase** (within ~120px) and are **solid** (you bump & stop, can't phase through); contact costs a heart + 1.2s grace. Flame traps are solid too. Potions score & heal (walk-through) | [DungeonRoom.ts](../server/src/rooms/DungeonRoom.ts) + [monster.ts](../server/src/sim/monster.ts) + [collision.ts](../server/src/sim/collision.ts) (`slideMove`) |
| **The drift** ⭐ | ✅ (Slices 1–2) Chunk world (7×5) + follow-camera. Chunks **re-roll their archetype on return**, and each archetype **spawns its own content** (DEN→monsters, CORRIDOR→traps, NOOK/SHRINE→potions). | [chunks.ts](../server/src/sim/chunks.ts) + [DungeonRoom.ts](../server/src/rooms/DungeonRoom.ts) `updateDrift`/`generateContent` |
| **The director** | ✅ A procedural dungeon-master **picks each re-rolled room** from player state: healthy/deep → dens & traps; near death → shrines & loot. Deterministic, tested, can't pick an invalid room (AI version deferred as the "ceiling" exhibit) | [director.ts](../server/src/sim/director.ts) `pickArchetype` |
| **Rooms & walls** | ✅ Each chunk is a walled room (Kenney CC0 stone) with doorways; player + thrown blades are blocked, monsters phase. Layout is a **connected maze** (spanning tree → never sealed), varied openings | [chunks.ts](../server/src/sim/chunks.ts) `chunkWalls`/`mazeDoors` |
| **Drifting walls** | ✅ The maze **reshuffles off-screen** as you explore — only edges with both rooms off-screen move; visible rooms pinned; connectivity repaired every re-maze; doors stay symmetric | [DungeonRoom.ts](../server/src/rooms/DungeonRoom.ts) `remazeRerolled` + `mazeDoorsConstrained` |
| **The fail state** | ✅ Shared hearts (3); reach 0 → run ends → auto-resets (roguelike restart) | `DungeonRoom.ts` (`endRun`/`resetRun`) |

### The 60-second loop

Dodge the red hazard squares, grab the pink heart pickups (each = **+1 score**, and **+1 heart** if you're
below 3). Hazards cost a heart on contact, then give you a brief flashing grace window so one square can't
drain you instantly. Hearts are a **shared** pool — co-op lives or dies together. Hit zero and the run ends
and regenerates. The pull is the score: how high before you slip up?

### Controls

- **Move:** `W A S D` or the arrow keys. Diagonals are normalized (no speed boost for running corner-wards).
- **Throw:** `Space` — flings a blade in your facing (last-move) direction; one hit kills a monster (+1 score).
- Your explorer is the **knight**; your co-op partner is the **mage**. Skulls/flames hurt (and are solid);
  red potions heal & score.

### Rules / tuning (all server-side, in `DungeonRoom.ts`)

| Knob | Value |
|---|---|
| Starting / max hearts | 3 / 3 (shared) |
| Move speed | 160 px/s |
| Monsters | 5 skulls; wander 45px/s, **chase 110px/s** within a 120px radius |
| Pickups active at once | 2 (respawn clear of hazards on collect) |
| Post-hit grace (i-frames) | 1.2 s |
| Run reset delay | 1.8 s |

### Why it's all server-authoritative

Movement, heart loss, scoring, and death **all** happen on the server; the client sends intent and renders
results. A player can't fake a position, refuse damage, or inflate a score — and in co-op both players see
one identical truth. This is the precondition for the drifting-dungeon mechanic (stability = the union of
both players' viewports), which can't work if the two clients disagree on anything.

### Verified (not hand-waved)

- 11 vitest cases on the pure sim (`movement.ts`, `collision.ts`) — green.
- A scripted client played the whole loop against the live server: pickup → score up & pool refills;
  hazard → heart lost + i-frames; drain → `gameOver`; then auto-reset to 3 hearts / 0 score. All passed.

### Why movement lives on the server

The client sends an *intent* (which keys are held); the server computes the position and broadcasts it.
This keeps a single source of truth so two players can never disagree on where they are — the precondition
for the drifting-dungeon mechanic, where stability is the *union* of both players' viewports.

## The gate that's left: the playtest

The code loop is closed and verified. The *real* gate is **feel**, and only a human can call it:
play 60 seconds with no instructions — do you want another round? If yes, it passes and we move on.
If it's flat, we tune *this loop* (speed, hazard count/placement, spawn pacing,
i-frame length) before adding anything — the knobs above are all one-line changes.

Only after that gate do **sprites (Stage 4)** and the **drifting chunk grid** land.
