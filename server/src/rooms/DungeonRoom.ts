import { MapSchema, Schema, type } from "@colyseus/schema";
import { type Client, Room } from "@colyseus/core";
import { ARENA, clampToArena, type Input, NO_INPUT, PLAYER_HALF, stepPosition } from "../sim/movement.js";
import { aabbOverlap, type Box, slideMove } from "../sim/collision.js";
import { type DirectorState, pickArchetype } from "../sim/director.js";
import {
  MONSTER_CHASE_RADIUS,
  MONSTER_CHASE_SPEED,
  MONSTER_WANDER_SPEED,
  nearestWithin,
  type Pt,
  towards,
} from "../sim/monster.js";
import {
  ARCHETYPES,
  CHUNK,
  chunkKey,
  chunkWalls,
  DOOR_BOTTOM,
  DOOR_RIGHT,
  GRID,
  mazeDoors,
  mazeDoorsConstrained,
  viewportChunkKeys,
  worldToChunk,
} from "../sim/chunks.js";

// --- Tuning knobs (all server-side; the client is told the results, never these) -------
const HEARTS_START = 3;
const HEARTS_MAX = 3;
const PLAYER_SIZE = 20;
const MONSTER_SIZE = 28; // damage hitbox
const TRAP_SIZE = 24; // damage hitbox
const MONSTER_SOLID = 22; // physical (block) box — smaller than damage, so a bump hurts before it stops you
const TRAP_SOLID = 20;
const PICKUP_SIZE = 16;
const PROJECTILE_SPEED = 360; // px/s — faster than anything else, so a thrown hit lands
const PROJECTILE_SIZE = 12;
const THROW_COOLDOWN_MS = 300; // no spamming
const PROJECTILE_LIFETIME_MS = 1200;
const INVULN_MS = 1200; // grace after a hit
const SPAWN_GRACE_MS = 2000; // grace after (re)spawning, so you can get your bearings
const RESET_DELAY_MS = 1800;
const DRIFT_INTERVAL_S = 0.15;
const CHUNK_PAD = 44; // keep content this far inside a chunk's edges

// How many of what each archetype spawns into its chunk. THIS is "the archetype means something".
const CONTENT: Record<string, { monsters: number; traps: number; pickups: number }> = {
  EMPTY_HALL: { monsters: 0, traps: 0, pickups: 0 },
  MONSTER_DEN: { monsters: 2, traps: 0, pickups: 0 },
  TRAP_CORRIDOR: { monsters: 0, traps: 3, pickups: 0 },
  TREASURE_NOOK: { monsters: 0, traps: 0, pickups: 2 },
  SHRINE: { monsters: 0, traps: 0, pickups: 1 },
};

const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

// --- Synced state (this is the truth; clients render exactly this) ---------------------
export class Player extends Schema {
  @type("number") x = 0;
  @type("number") y = 0;
  @type("boolean") invuln = false;
}
export class Monster extends Schema {
  @type("number") x = 0;
  @type("number") y = 0;
}
export class Trap extends Schema {
  @type("number") x = 0;
  @type("number") y = 0;
}
export class Pickup extends Schema {
  @type("number") x = 0;
  @type("number") y = 0;
}
export class Projectile extends Schema {
  @type("number") x = 0;
  @type("number") y = 0;
  @type("number") vx = 0; // velocity — clients use it to point the sprite where it's flying
  @type("number") vy = 0;
}
export class Chunk extends Schema {
  @type("number") cx = 0;
  @type("number") cy = 0;
  @type("number") archetype = 0;
  @type("number") version = 0;
  @type("number") doors = 0; // bitmask: which edges have a doorway (top/right/bottom/left)
}

export class DungeonState extends Schema {
  @type("number") hearts = HEARTS_START; // shared pool — co-op lives or dies together
  @type("number") score = 0;
  @type("boolean") gameOver = false;
  @type({ map: Player }) players = new MapSchema<Player>();
  @type({ map: Monster }) monsters = new MapSchema<Monster>();
  @type({ map: Trap }) traps = new MapSchema<Trap>();
  @type({ map: Pickup }) pickups = new MapSchema<Pickup>();
  @type({ map: Projectile }) projectiles = new MapSchema<Projectile>();
  @type({ map: Chunk }) chunks = new MapSchema<Chunk>();
}

interface Bucket {
  monsters: Set<string>;
  traps: Set<string>;
  pickups: Set<string>;
}

export class DungeonRoom extends Room<DungeonState> {
  maxClients = 2; // co-op cap from the spec

  // Server-only bookkeeping.
  private inputs = new Map<string, Input>();
  private invulnUntil = new Map<string, number>();
  private facing = new Map<string, { x: number; y: number }>(); // last move direction, per player
  private throwReady = new Map<string, number>(); // per-player throw cooldown timestamp
  private projExpiry = new Map<string, number>(); // when each projectile dies (per id)
  private wander = new Map<string, { angle: number; until: number }>(); // per monster id
  private chunkContent = new Map<string, Bucket>(); // which entities belong to which chunk
  private wallsByChunk = new Map<string, Box[]>(); // static room walls, precomputed per chunk
  private seq = 0;
  private stable = new Set<string>();
  private dirty = new Set<string>();
  private driftAccum = 0;

  private id() {
    return String(this.seq++);
  }

  onCreate() {
    this.setState(new DungeonState());

    // Seed the world: a connected maze of doors, then a chunk per cell with a random archetype.
    const maze = mazeDoors(GRID.cols, GRID.rows, Math.random);
    for (let cy = 0; cy < GRID.rows; cy++) {
      for (let cx = 0; cx < GRID.cols; cx++) {
        const key = chunkKey(cx, cy);
        const c = new Chunk();
        c.cx = cx;
        c.cy = cy;
        c.archetype = pickArchetype(this.directorState(), Math.random);
        c.doors = maze.get(key) ?? 0;
        this.state.chunks.set(key, c);
        this.wallsByChunk.set(key, chunkWalls(cx, cy, c.doors)); // walls follow the maze (static across re-rolls)
        this.generateContent(key, cx, cy, c.archetype);
      }
    }

    this.onMessage("input", (client, raw: Partial<Input>) => {
      this.inputs.set(client.sessionId, {
        up: raw?.up === true,
        down: raw?.down === true,
        left: raw?.left === true,
        right: raw?.right === true,
      });
    });

    // Throw a projectile in the player's facing (= last movement) direction.
    this.onMessage("throw", (client) => this.throwProjectile(client.sessionId));

    this.setSimulationInterval((deltaMs) => this.step(deltaMs / 1000), 1000 / 60);
    console.log(`[drift] room ${this.roomId} created`);
  }

  // --- Chunk content: the archetype's "meaning" ----------------------------------------
  private spawnPos(cx: number, cy: number): { x: number; y: number } {
    return {
      x: cx * CHUNK.w + rand(CHUNK_PAD, CHUNK.w - CHUNK_PAD),
      y: cy * CHUNK.h + rand(CHUNK_PAD, CHUNK.h - CHUNK_PAD),
    };
  }

  private generateContent(key: string, cx: number, cy: number, archetype: number) {
    const bucket: Bucket = { monsters: new Set(), traps: new Set(), pickups: new Set() };
    const recipe = CONTENT[ARCHETYPES[archetype]] ?? CONTENT.EMPTY_HALL;

    for (let i = 0; i < recipe.monsters; i++) {
      const id = this.id();
      const p = this.spawnPos(cx, cy);
      const m = new Monster();
      m.x = p.x;
      m.y = p.y;
      this.state.monsters.set(id, m);
      this.wander.set(id, { angle: rand(0, Math.PI * 2), until: 0 });
      bucket.monsters.add(id);
    }
    for (let i = 0; i < recipe.traps; i++) {
      const id = this.id();
      const p = this.spawnPos(cx, cy);
      const t = new Trap();
      t.x = p.x;
      t.y = p.y;
      this.state.traps.set(id, t);
      bucket.traps.add(id);
    }
    for (let i = 0; i < recipe.pickups; i++) {
      const id = this.id();
      const p = this.spawnPos(cx, cy);
      const pk = new Pickup();
      pk.x = p.x;
      pk.y = p.y;
      this.state.pickups.set(id, pk);
      bucket.pickups.add(id);
    }
    this.chunkContent.set(key, bucket);
  }

  private clearContent(key: string) {
    const b = this.chunkContent.get(key);
    if (!b) return;
    for (const id of b.monsters) {
      this.state.monsters.delete(id);
      this.wander.delete(id);
    }
    for (const id of b.traps) this.state.traps.delete(id);
    for (const id of b.pickups) this.state.pickups.delete(id);
    this.chunkContent.delete(key);
  }

  // --- The simulation tick -------------------------------------------------------------
  private step(dt: number) {
    if (this.state.gameOver) return;
    const now = Date.now();

    this.stepMonsters(dt, now);
    this.stepProjectiles(dt, now);

    // Solid obstacles the players can't walk through: monsters + traps (NOT pickups).
    // Built once per tick from current positions (monsters already moved this tick).
    const solids: Box[] = [];
    this.state.monsters.forEach((m) => solids.push({ x: m.x, y: m.y, w: MONSTER_SOLID, h: MONSTER_SOLID }));
    this.state.traps.forEach((t) => solids.push({ x: t.x, y: t.y, w: TRAP_SOLID, h: TRAP_SOLID }));

    this.state.players.forEach((player, sessionId) => {
      const input = this.inputs.get(sessionId) ?? NO_INPUT;

      // remember which way you're facing = the last direction you moved (for throwing)
      const fx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      const fy = (input.down ? 1 : 0) - (input.up ? 1 : 0);
      if (fx !== 0 || fy !== 0) {
        const len = Math.hypot(fx, fy);
        this.facing.set(sessionId, { x: fx / len, y: fy / len });
      }

      // desired position from input, then resolve against solids + the room walls you're in
      const desired = stepPosition({ x: player.x, y: player.y }, input, dt);
      const here = { x: player.x, y: player.y, w: PLAYER_SIZE, h: PLAYER_SIZE };
      const moved = slideMove(here, desired, solids.concat(this.wallsAt(player.x, player.y)));
      player.x = moved.x;
      player.y = moved.y;

      const invulnerable = now < (this.invulnUntil.get(sessionId) ?? 0);
      player.invuln = invulnerable;
      const pbox = { x: player.x, y: player.y, w: PLAYER_SIZE, h: PLAYER_SIZE };

      // collect pickups
      const collected: string[] = [];
      this.state.pickups.forEach((pk, id) => {
        if (aabbOverlap(pbox, { x: pk.x, y: pk.y, w: PICKUP_SIZE, h: PICKUP_SIZE })) collected.push(id);
      });
      for (const id of collected) {
        this.state.pickups.delete(id);
        this.state.score += 1;
        if (this.state.hearts < HEARTS_MAX) this.state.hearts += 1;
      }

      // take damage from monsters OR traps (one heart per hit, then i-frames)
      if (!invulnerable) {
        let hurt = false;
        this.state.monsters.forEach((m) => {
          if (!hurt && aabbOverlap(pbox, { x: m.x, y: m.y, w: MONSTER_SIZE, h: MONSTER_SIZE })) hurt = true;
        });
        if (!hurt)
          this.state.traps.forEach((t) => {
            if (!hurt && aabbOverlap(pbox, { x: t.x, y: t.y, w: TRAP_SIZE, h: TRAP_SIZE })) hurt = true;
          });
        if (hurt) {
          this.state.hearts -= 1;
          this.invulnUntil.set(sessionId, now + INVULN_MS);
          player.invuln = true;
          if (this.state.hearts <= 0) this.endRun();
        }
      }
    });

    this.driftAccum += dt;
    if (this.driftAccum >= DRIFT_INTERVAL_S) {
      this.driftAccum = 0;
      this.updateDrift();
    }
  }

  // Monsters wander until a player is within MONSTER_CHASE_RADIUS, then hunt the nearest.
  private stepMonsters(dt: number, now: number) {
    const players: Pt[] = [];
    this.state.players.forEach((p) => players.push({ x: p.x, y: p.y }));

    this.state.monsters.forEach((m, id) => {
      const here = { x: m.x, y: m.y };
      const prey = nearestWithin(here, players, MONSTER_CHASE_RADIUS);
      let vx: number;
      let vy: number;
      if (prey) {
        const dir = towards(here, prey);
        vx = dir.x * MONSTER_CHASE_SPEED;
        vy = dir.y * MONSTER_CHASE_SPEED;
      } else {
        const w = this.wander.get(id) ?? { angle: 0, until: 0 };
        if (now >= w.until) {
          w.angle = rand(0, Math.PI * 2);
          w.until = now + rand(800, 2000);
          this.wander.set(id, w);
        }
        vx = Math.cos(w.angle) * MONSTER_WANDER_SPEED;
        vy = Math.sin(w.angle) * MONSTER_WANDER_SPEED;
      }
      const moved = clampToArena({ x: m.x + vx * dt, y: m.y + vy * dt });
      m.x = moved.x;
      m.y = moved.y;
      const atWall =
        moved.x <= PLAYER_HALF ||
        moved.x >= ARENA.w - PLAYER_HALF ||
        moved.y <= PLAYER_HALF ||
        moved.y >= ARENA.h - PLAYER_HALF;
      if (!prey && atWall) {
        const w = this.wander.get(id);
        if (w) w.until = now;
      }
    });
  }

  // A summary of how the run is going, for the dungeon-master director.
  private directorState(): DirectorState {
    return { hearts: this.state.hearts, maxHearts: HEARTS_MAX, score: this.state.score };
  }

  // The room walls of whatever chunk a world point is in (for collision).
  private wallsAt(x: number, y: number): Box[] {
    const c = worldToChunk(x, y);
    return this.wallsByChunk.get(chunkKey(c.cx, c.cy)) ?? [];
  }

  // --- Projectiles ---------------------------------------------------------------------
  private throwProjectile(sessionId: string) {
    const player = this.state.players.get(sessionId);
    if (!player) return;
    const now = Date.now();
    if (now < (this.throwReady.get(sessionId) ?? 0)) return; // cooldown
    this.throwReady.set(sessionId, now + THROW_COOLDOWN_MS);

    const f = this.facing.get(sessionId) ?? { x: 0, y: 1 }; // default: throw downward
    const id = this.id();
    const pr = new Projectile();
    pr.x = player.x + f.x * 16; // spawn just ahead of the player
    pr.y = player.y + f.y * 16;
    pr.vx = f.x * PROJECTILE_SPEED;
    pr.vy = f.y * PROJECTILE_SPEED;
    this.state.projectiles.set(id, pr);
    this.projExpiry.set(id, now + PROJECTILE_LIFETIME_MS);
  }

  private stepProjectiles(dt: number, now: number) {
    const dead: string[] = [];
    this.state.projectiles.forEach((pr, id) => {
      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;

      // expired or out of the world?
      if (now >= (this.projExpiry.get(id) ?? 0) || pr.x < 0 || pr.x > ARENA.w || pr.y < 0 || pr.y > ARENA.h) {
        dead.push(id);
        return;
      }
      // hit a wall? thrown blades don't pass through stone
      const box = { x: pr.x, y: pr.y, w: PROJECTILE_SIZE, h: PROJECTILE_SIZE };
      if (this.wallsAt(pr.x, pr.y).some((w) => aabbOverlap(box, w))) {
        dead.push(id);
        return;
      }
      // hit a monster? (one hit kills it; killing scores)
      let hit: string | null = null;
      this.state.monsters.forEach((m, mid) => {
        if (!hit && aabbOverlap(box, { x: m.x, y: m.y, w: MONSTER_SIZE, h: MONSTER_SIZE })) hit = mid;
      });
      if (hit) {
        this.state.monsters.delete(hit);
        this.wander.delete(hit);
        this.state.score += 1;
        dead.push(id);
      }
    });
    for (const id of dead) {
      this.state.projectiles.delete(id);
      this.projExpiry.delete(id);
    }
  }

  // --- The drift -----------------------------------------------------------------------
  private updateDrift() {
    const next = new Set<string>();
    this.state.players.forEach((p) => {
      for (const k of viewportChunkKeys(p.x, p.y)) next.add(k);
    });

    const rerolled: string[] = [];
    for (const k of next) {
      if (!this.stable.has(k) && this.dirty.has(k)) {
        this.rerollChunk(k);
        this.dirty.delete(k);
        rerolled.push(k);
      }
    }
    for (const k of this.stable) {
      if (!next.has(k)) this.dirty.add(k);
    }
    this.stable = next;

    // Walls drift too: reshuffle the re-rolled (off-screen) chunks' doors. Edges touching a
    // TRULY-visible chunk (no margin) stay pinned, so the rooms you can see never change shape.
    if (rerolled.length > 0) {
      const visible = new Set<string>();
      this.state.players.forEach((p) => {
        for (const k of viewportChunkKeys(p.x, p.y, 0)) visible.add(k);
      });
      this.remazeRerolled(rerolled, visible);
    }
  }

  // Re-generate the maze, freeing only the edges of just-re-rolled chunks that face off-screen
  // neighbours; everything else is pinned to its current state. A connectivity repair inside
  // mazeDoorsConstrained guarantees no region is ever sealed off.
  private remazeRerolled(rerolled: string[], visible: Set<string>) {
    const rer = new Set(rerolled);
    const fixedOpen = new Set<string>();
    const fixedClosed = new Set<string>();
    const isOpen = (dir: "h" | "v", cx: number, cy: number) => {
      const c = this.state.chunks.get(chunkKey(cx, cy));
      if (!c) return false;
      return dir === "h" ? !!(c.doors & DOOR_RIGHT) : !!(c.doors & DOOR_BOTTOM);
    };
    const consider = (dir: "h" | "v", cx: number, cy: number, nKey: string) => {
      const aKey = chunkKey(cx, cy);
      // free to reshuffle only if it's a re-rolled chunk's edge AND neither side is on screen
      const free = (rer.has(aKey) || rer.has(nKey)) && !visible.has(aKey) && !visible.has(nKey);
      if (!free) (isOpen(dir, cx, cy) ? fixedOpen : fixedClosed).add(`${dir}:${cx},${cy}`);
    };
    for (let cy = 0; cy < GRID.rows; cy++) {
      for (let cx = 0; cx < GRID.cols; cx++) {
        if (cx < GRID.cols - 1) consider("h", cx, cy, chunkKey(cx + 1, cy));
        if (cy < GRID.rows - 1) consider("v", cx, cy, chunkKey(cx, cy + 1));
      }
    }
    const doors = mazeDoorsConstrained(GRID.cols, GRID.rows, Math.random, fixedOpen, fixedClosed);
    doors.forEach((d, key) => {
      const c = this.state.chunks.get(key);
      if (c && c.doors !== d) {
        c.doors = d;
        this.wallsByChunk.set(key, chunkWalls(c.cx, c.cy, d));
        c.version += 1; // door change → client redraws this (off-screen) chunk
      }
    });
  }

  private rerollChunk(key: string) {
    const c = this.state.chunks.get(key);
    if (!c) return;
    // the director picks the new room from player state; `avoid` keeps it a visible change
    c.archetype = pickArchetype(this.directorState(), Math.random, c.archetype);
    c.version += 1;
    // rebuild the room: clear the old content, spawn the new archetype's content
    this.clearContent(key);
    this.generateContent(key, c.cx, c.cy, c.archetype);
  }

  // --- Run lifecycle -------------------------------------------------------------------
  private endRun() {
    this.state.hearts = 0;
    this.state.gameOver = true;
    this.clock.setTimeout(() => this.resetRun(), RESET_DELAY_MS);
  }

  private resetRun() {
    this.state.hearts = HEARTS_START;
    this.state.score = 0;
    this.state.gameOver = false;
    this.invulnUntil.clear();
    this.dirty.clear();
    this.stable.clear();

    // clear any projectiles in flight
    const flying: string[] = [];
    this.state.projectiles.forEach((_, id) => flying.push(id));
    for (const id of flying) this.state.projectiles.delete(id);
    this.projExpiry.clear();

    // a fresh dungeon: new maze of doors, re-rolled archetypes, regenerated content
    const maze = mazeDoors(GRID.cols, GRID.rows, Math.random);
    this.state.chunks.forEach((c, key) => {
      c.archetype = pickArchetype(this.directorState(), Math.random);
      c.doors = maze.get(key) ?? 0;
      c.version += 1;
      this.wallsByChunk.set(key, chunkWalls(c.cx, c.cy, c.doors));
      this.clearContent(key);
      this.generateContent(key, c.cx, c.cy, c.archetype);
    });

    const now = Date.now();
    let slot = 0;
    this.state.players.forEach((p, sid) => {
      p.x = ARENA.w / 2 + (slot === 0 ? -30 : 30);
      p.y = ARENA.h / 2;
      p.invuln = true;
      this.invulnUntil.set(sid, now + SPAWN_GRACE_MS);
      slot++;
    });
  }

  onJoin(client: Client) {
    const player = new Player();
    const slot = this.state.players.size;
    player.x = ARENA.w / 2 + (slot === 0 ? -30 : 30);
    player.y = ARENA.h / 2;
    player.invuln = true;
    this.state.players.set(client.sessionId, player);
    this.inputs.set(client.sessionId, { ...NO_INPUT });
    this.invulnUntil.set(client.sessionId, Date.now() + SPAWN_GRACE_MS);
    console.log(`[drift] ${client.sessionId} joined (${this.state.players.size}/${this.maxClients})`);
  }

  onLeave(client: Client) {
    this.state.players.delete(client.sessionId);
    this.inputs.delete(client.sessionId);
    this.invulnUntil.delete(client.sessionId);
    this.facing.delete(client.sessionId);
    this.throwReady.delete(client.sessionId);
    console.log(`[drift] ${client.sessionId} left (${this.state.players.size}/${this.maxClients})`);
  }
}
