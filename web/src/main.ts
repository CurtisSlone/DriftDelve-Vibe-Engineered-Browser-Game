import {
  Actor,
  Color,
  DisplayMode,
  Engine,
  Font,
  ImageSource,
  Keys,
  Label,
  type Sprite,
  SpriteSheet,
  TextAlign,
  TileMap,
  vec,
} from "excalibur";
import type { Room } from "colyseus.js";
import { type Input, joinDungeon } from "./net";
import "./style.css";

const HUD_MAX_HEARTS = 3;
const CHUNK = { w: 320, h: 320 }; // mirrors the server's chunk size

// Archetypes (must match server ARCHETYPES order). Each tints its chunk floor + names it.
const ARCHETYPES = ["EMPTY_HALL", "MONSTER_DEN", "TRAP_CORRIDOR", "TREASURE_NOOK", "SHRINE"];
const ARCHETYPE_TINT = [
  Color.fromHex("#ffffff"), // EMPTY_HALL — plain tan
  Color.fromHex("#ff9a9a"), // MONSTER_DEN — red
  Color.fromHex("#9fc0e0"), // TRAP_CORRIDOR — cold blue
  Color.fromHex("#ffe08a"), // TREASURE_NOOK — gold
  Color.fromHex("#c9a3ff"), // SHRINE — purple
];
const ARCHETYPE_TEXT = ["#e8e8e8", "#ff7676", "#8fd0ff", "#ffd36b", "#d6b3ff"];

// --- The renderer ----------------------------------------------------------
const game = new Engine({
  canvasElementId: "game",
  width: 800,
  height: 450,
  displayMode: DisplayMode.Fixed,
  backgroundColor: Color.fromHex("#0b0e14"),
  pixelArt: true,
  suppressPlayButton: true,
});

const hud = document.getElementById("hud");
const setHud = (html: string) => {
  if (hud) hud.innerHTML = html;
};
setHud(`<span class="text-amber-300">Driftdelve</span> · loading the dungeon…`);

// --- Sprites ---------------------------------------------------------------
const sheetImg = new ImageSource("/tiles/tilemap_packed.png");
await sheetImg.load();
const SHEET = SpriteSheet.fromImageSource({
  image: sheetImg,
  grid: { rows: 11, columns: 12, spriteWidth: 16, spriteHeight: 16 },
});
const tile = (col: number, row: number, scale: number, tint?: Color): Sprite => {
  const s = SHEET.getSprite(col, row).clone();
  s.scale = vec(scale, scale);
  if (tint) s.tint = tint;
  return s;
};
const KNIGHT = () => tile(0, 8, 1.5); // #96 — you
const MAGE = () => tile(0, 7, 1.5); // #84 — your co-op partner
const SKULL = () => tile(1, 10, 1.75); // #121 — monster (MONSTER_DEN)
const FLAME = () => tile(5, 2, 1.5); // #29 — trap (TRAP_CORRIDOR)
const POTION = () => tile(7, 9, 1.25); // #115 — heart pickup (TREASURE_NOOK / SHRINE)
const DAGGER = () => tile(7, 8, 1.0); // #103 — thrown projectile
const WALL = () => tile(4, 3, 2); // #40 — stone wall (untinted), 32px
const FLOOR_TILES: Array<[number, number]> = [
  [0, 4],
  [2, 4],
  [1, 4],
  [3, 4],
]; // #48/#50 plain, #49/#51 pebbled

await game.start();

// --- The server link -------------------------------------------------------
let room: Room;
try {
  room = await joinDungeon();
} catch (err) {
  setHud(
    `<span class="text-amber-300">Driftdelve</span> · ` +
      `<span class="text-rose-400">● offline</span> — is the game server running? (pnpm dev)`,
  );
  console.error("Failed to reach the dungeon server:", err);
  throw err;
}

// --- Input -----------------------------------------------------------------
const readInput = (): Input => {
  const kb = game.input.keyboard;
  return {
    up: kb.isHeld(Keys.W) || kb.isHeld(Keys.Up),
    down: kb.isHeld(Keys.S) || kb.isHeld(Keys.Down),
    left: kb.isHeld(Keys.A) || kb.isHeld(Keys.Left),
    right: kb.isHeld(Keys.D) || kb.isHeld(Keys.Right),
  };
};
let lastSent = "";
game.on("preupdate", () => {
  const input = readInput();
  const encoded = `${+input.up}${+input.down}${+input.left}${+input.right}`;
  if (encoded !== lastSent) {
    room.send("input", input);
    lastSent = encoded;
  }
  // throw on the frame Space is pressed (server decides facing + cooldown)
  if (game.input.keyboard.wasPressed(Keys.Space)) room.send("throw");
});

// --- Render: mirror server state -------------------------------------------
const playerActors = new Map<string, Actor>();
const pickupActors = new Map<string, Actor>();
const monsterActors = new Map<string, Actor>();
const trapActors = new Map<string, Actor>();
const projectileActors = new Map<string, Actor>();
const chunkRender = new Map<string, { tm: TileMap; label: Label; version: number }>();
let cameraFollowing = false;

type P = { x: number; y: number; invuln: boolean };
type XY = { x: number; y: number };
type Ch = { cx: number; cy: number; archetype: number; version: number; doors: number };

// Generic "sync a MapSchema of {x,y} entities onto sprite Actors" — used for monsters,
// traps, and pickups. Creates on first sight, moves each frame, removes when the server drops it.
function syncEntities(
  collection: { forEach: (cb: (e: XY, id: string) => void) => void; has: (id: string) => boolean } | undefined,
  actors: Map<string, Actor>,
  makeSprite: () => Sprite,
  z = 0,
) {
  if (!collection) return;
  collection.forEach((e, id) => {
    let actor = actors.get(id);
    if (!actor) {
      actor = new Actor({ pos: vec(e.x, e.y), z });
      actor.graphics.use(makeSprite());
      actors.set(id, actor);
      game.add(actor);
    }
    actor.pos.setTo(e.x, e.y);
  });
  for (const [id, actor] of actors) {
    if (!collection.has(id)) {
      actor.kill();
      actors.delete(id);
    }
  }
}

// Which tiles of a chunk are wall? Perimeter, minus a centered doorway on edges whose door bit
// is set in `doors` (the synced maze data). Mirrors the server's chunkWalls() collision.
function isWallCell(tx: number, ty: number, cols: number, rows: number, doors: number): boolean {
  const onTop = ty === 0;
  const onBottom = ty === rows - 1;
  const onLeft = tx === 0;
  const onRight = tx === cols - 1;
  if (!(onTop || onBottom || onLeft || onRight)) return false; // interior floor
  const door = (i: number) => i === 4 || i === 5; // center 2 tiles = the 64px doorway
  if (onTop && doors & 1 && door(tx)) return false; // DOOR_TOP
  if (onBottom && doors & 4 && door(tx)) return false; // DOOR_BOTTOM
  if (onLeft && doors & 8 && door(ty)) return false; // DOOR_LEFT
  if (onRight && doors & 2 && door(ty)) return false; // DOOR_RIGHT
  return true;
}

function buildChunk(cx: number, cy: number, archetypeIdx: number, doors: number): { tm: TileMap; label: Label } {
  const SIZE = 32;
  const cols = Math.ceil(CHUNK.w / SIZE);
  const rows = Math.ceil(CHUNK.h / SIZE);
  const tm = new TileMap({ pos: vec(cx * CHUNK.w, cy * CHUNK.h), tileWidth: SIZE, tileHeight: SIZE, columns: cols, rows });
  tm.z = -10;
  const tint = ARCHETYPE_TINT[archetypeIdx];
  const variants = FLOOR_TILES.map(([c, r]) => tile(c, r, 2, tint)); // shared across this chunk's tiles
  const wall = WALL();
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const t = tm.getTile(x, y);
      if (!t) continue;
      t.addGraphic(variants[(x + y) % variants.length]); // floor
      if (isWallCell(x, y, cols, rows, doors)) t.addGraphic(wall); // stone wall on top
    }
  }
  game.currentScene.add(tm);

  const label = new Label({
    text: ARCHETYPES[archetypeIdx],
    pos: vec(cx * CHUNK.w + CHUNK.w / 2, cy * CHUNK.h + 8),
    font: new Font({
      size: 11,
      family: "monospace",
      bold: true,
      color: Color.fromHex(ARCHETYPE_TEXT[archetypeIdx]),
      textAlign: TextAlign.Center,
      shadow: { blur: 2, offset: vec(0, 1), color: Color.Black },
    }),
  });
  label.z = -9;
  game.add(label);
  return { tm, label };
}

game.on("postupdate", () => {
  const s = room.state;
  if (!s || !s.players) return;

  // chunks — (re)build any that are new or whose version changed (a re-roll)
  if (s.chunks) {
    s.chunks.forEach((c: Ch, key: string) => {
      const prev = chunkRender.get(key);
      if (!prev || prev.version !== c.version) {
        if (prev) {
          game.currentScene.remove(prev.tm);
          prev.label.kill();
        }
        const built = buildChunk(c.cx, c.cy, c.archetype, c.doors);
        chunkRender.set(key, { ...built, version: c.version });
      }
    });
  }

  // chunk content (spawned by archetype): mobile monsters, static traps, pickups
  syncEntities(s.monsters, monsterActors, SKULL, -1);
  syncEntities(s.traps, trapActors, FLAME, -1);

  // players
  s.players.forEach((p: P, sessionId: string) => {
    let actor = playerActors.get(sessionId);
    if (!actor) {
      actor = new Actor({ pos: vec(p.x, p.y) });
      actor.graphics.use(sessionId === room.sessionId ? KNIGHT() : MAGE());
      playerActors.set(sessionId, actor);
      game.add(actor);
      // camera follows YOUR explorer through the world
      if (sessionId === room.sessionId && !cameraFollowing) {
        game.currentScene.camera.strategy.elasticToActor(actor, 0.85, 0.85);
        cameraFollowing = true;
      }
    }
    actor.pos.setTo(p.x, p.y);
    actor.graphics.opacity = p.invuln ? 0.35 : 1;
  });
  for (const [sessionId, actor] of playerActors) {
    if (!s.players.has(sessionId)) {
      actor.kill();
      playerActors.delete(sessionId);
    }
  }

  // pickups
  syncEntities(s.pickups, pickupActors, POTION, 0);

  // projectiles — fly toward the throw direction; rotate the blade to match its velocity
  if (s.projectiles) {
    s.projectiles.forEach((pr: { x: number; y: number; vx: number; vy: number }, id: string) => {
      let actor = projectileActors.get(id);
      if (!actor) {
        actor = new Actor({ pos: vec(pr.x, pr.y), z: 1 });
        actor.graphics.use(DAGGER());
        projectileActors.set(id, actor);
        game.add(actor);
      }
      actor.pos.setTo(pr.x, pr.y);
      actor.rotation = Math.atan2(pr.vy, pr.vx) + Math.PI / 2; // sprite points up by default
    });
    for (const [id, actor] of projectileActors) {
      if (!s.projectiles.has(id)) {
        actor.kill();
        projectileActors.delete(id);
      }
    }
  }

  updateHud(s);
});

function heartsHtml(hearts: number): string {
  const full = "♥".repeat(Math.max(0, hearts));
  const empty = "♡".repeat(Math.max(0, HUD_MAX_HEARTS - hearts));
  return `<span class="text-rose-400">${full}</span><span class="text-slate-600">${empty}</span>`;
}

function updateHud(s: { hearts: number; score: number; gameOver: boolean; players: { size: number } }) {
  const bar =
    `<span class="text-amber-300">Driftdelve</span> &nbsp; ` +
    `${heartsHtml(s.hearts)} &nbsp; ` +
    `<span class="text-slate-300">score ${s.score}</span> &nbsp; ` +
    `<span class="text-slate-500">${s.players.size} explorer${s.players.size === 1 ? "" : "s"} · WASD / arrows · Space = throw · the dungeon re-rolls behind you</span>`;

  const banner = s.gameOver
    ? `<div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none">
         <div style="text-align:center">
           <div style="font-size:2rem;color:#f06a8b;font-weight:700">RUN ENDED</div>
           <div style="color:#9aa4b2;margin-top:.25rem">score ${s.score} · regenerating the dungeon…</div>
         </div>
       </div>`
    : "";

  setHud(bar + banner);
}
