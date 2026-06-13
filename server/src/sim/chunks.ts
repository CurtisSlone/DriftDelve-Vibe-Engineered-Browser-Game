// The drifting dungeon, core math — pure and testable. The world is a grid of chunks.
// A chunk is "stable" while it sits inside any player's viewport (plus a 1-chunk margin);
// when it leaves every viewport it goes dirty, and the next time it's seen it re-rolls.
// This module only answers "which chunks does a viewport cover?" and "what's a chunk's key?"
// — the room owns the dirty-set bookkeeping and the RNG. No Colyseus, no I/O.

export const CHUNK = { w: 320, h: 320 } as const; // a chunk, in world pixels
export const GRID = { cols: 7, rows: 5 } as const; // world is GRID chunks…
export const WORLD = { w: CHUNK.w * GRID.cols, h: CHUNK.h * GRID.rows } as const; // …= 2240×1600 px
export const VIEW = { w: 800, h: 450 } as const; // a client's viewport, for stability
export const MARGIN = 1; // keep this many extra chunks stable around each viewport

// The closed list of room archetypes. The dungeon-master AI will pick from THIS set later
// (generative action, not text); for now the room picks deterministically/at random.
export const ARCHETYPES = ["EMPTY_HALL", "MONSTER_DEN", "TRAP_CORRIDOR", "TREASURE_NOOK", "SHRINE"] as const;
export type Archetype = (typeof ARCHETYPES)[number];

// Room template: each chunk is walled around its edges with a centered doorway to each
// neighbour. Edges on the world border are fully walled (no doorway → you can't leave).
export const WALL_THICK = 32; // wall thickness in px (one render tile)
export const DOOR_HALF = 32; // half the doorway width → a 64px opening, centered on the edge

export interface WallBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const chunkKey = (cx: number, cy: number): string => `${cx},${cy}`;

// Door bitmask flags for a chunk: which edges have an opening. Top/Right/Bottom/Left.
export const DOOR_TOP = 1;
export const DOOR_RIGHT = 2;
export const DOOR_BOTTOM = 4;
export const DOOR_LEFT = 8;

// Solid wall boxes (center-origin) for one chunk's room, given its `doors` bitmask. An edge
// with a door gets two wall segments flanking a centered opening; an edge without one is a full
// wall. World-border edges never get a door (the maze sets their bit to 0), so they're solid.
export function chunkWalls(cx: number, cy: number, doors: number): WallBox[] {
  const ox = cx * CHUNK.w;
  const oy = cy * CHUNK.h;
  const S = CHUNK.w; // chunks are square
  const T = WALL_THICK;
  const half = S / 2;
  const d = DOOR_HALF;
  const segLen = half - d; // length of each wall segment flanking a doorway
  const segMid = segLen / 2; // center offset of the first segment

  const boxes: WallBox[] = [];
  const edge = (border: boolean, horizontal: boolean, fixed: number) => {
    if (border) {
      // one full wall along the edge
      boxes.push(
        horizontal
          ? { x: ox + half, y: fixed, w: S, h: T }
          : { x: fixed, y: oy + half, w: T, h: S },
      );
      return;
    }
    // two segments flanking a centered doorway
    const a = segMid; // first segment center, from the near corner
    const b = half + d + segMid; // second segment center, past the doorway
    if (horizontal) {
      boxes.push({ x: ox + a, y: fixed, w: segLen, h: T });
      boxes.push({ x: ox + b, y: fixed, w: segLen, h: T });
    } else {
      boxes.push({ x: fixed, y: oy + a, w: T, h: segLen });
      boxes.push({ x: fixed, y: oy + b, w: T, h: segLen });
    }
  };

  // `border` arg = "no opening here → full wall". So a wall is full unless that edge has a door.
  edge(!(doors & DOOR_TOP), true, oy + T / 2);
  edge(!(doors & DOOR_BOTTOM), true, oy + S - T / 2);
  edge(!(doors & DOOR_LEFT), false, ox + T / 2);
  edge(!(doors & DOOR_RIGHT), false, ox + S - T / 2);
  return boxes;
}

const clampInt = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

// The chunk coordinate a world point falls in.
export function worldToChunk(x: number, y: number): { cx: number; cy: number } {
  return { cx: Math.floor(x / CHUNK.w), cy: Math.floor(y / CHUNK.h) };
}

type Edge = { cx: number; cy: number; dir: "h" | "v" };
const edgeId = (e: Edge) => `${e.dir}:${e.cx},${e.cy}`;
const allEdges = (cols: number, rows: number): Edge[] => {
  const edges: Edge[] = [];
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      if (cx < cols - 1) edges.push({ cx, cy, dir: "h" }); // edge to the right neighbour
      if (cy < rows - 1) edges.push({ cx, cy, dir: "v" }); // edge to the bottom neighbour
    }
  }
  return edges;
};
const shuffle = <T>(arr: T[], rng: () => number) => {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
};

// Build a connected maze of doors, with some edges PINNED to a fixed state (`fixedOpen` /
// `fixedClosed`) — used so a re-roll can leave the rooms around the players untouched while the
// off-screen ones reshuffle. Connectivity is still guaranteed: a spanning tree over the free
// edges, then a repair pass that opens pinned-closed edges only if a region would otherwise be
// sealed off. Pure given `rng`.
export function mazeDoorsConstrained(
  cols: number,
  rows: number,
  rng: () => number,
  fixedOpen: Set<string>,
  fixedClosed: Set<string>,
): Map<string, number> {
  const N = cols * rows;
  const parent = Array.from({ length: N }, (_, i) => i);
  const find = (a: number): number => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }
    return a;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return false;
    parent[ra] = rb;
    return true;
  };
  const idx = (cx: number, cy: number) => cy * cols + cx;
  const ends = (e: Edge): [number, number] =>
    e.dir === "h" ? [idx(e.cx, e.cy), idx(e.cx + 1, e.cy)] : [idx(e.cx, e.cy), idx(e.cx, e.cy + 1)];

  const edges = allEdges(cols, rows);
  const open = new Set<string>();

  // 1. pinned-open edges stay open (and connect their rooms)
  for (const e of edges) {
    if (fixedOpen.has(edgeId(e))) {
      open.add(edgeId(e));
      const [a, b] = ends(e);
      union(a, b);
    }
  }
  // 2. spanning tree over the FREE edges (not pinned either way)
  const free = shuffle(
    edges.filter((e) => !fixedOpen.has(edgeId(e)) && !fixedClosed.has(edgeId(e))),
    rng,
  );
  for (const e of free) {
    const [a, b] = ends(e);
    if (union(a, b)) open.add(edgeId(e));
  }
  // 3. connectivity repair: if any region is still cut off, open a pinned-closed edge to reconnect
  for (const e of shuffle(edges.filter((x) => fixedClosed.has(edgeId(x))), rng)) {
    const [a, b] = ends(e);
    if (union(a, b)) open.add(edgeId(e));
  }
  // 4. a few extra loops over free edges
  for (const e of free) {
    if (!open.has(edgeId(e)) && rng() < 0.12) open.add(edgeId(e));
  }

  const doors = new Map<string, number>();
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      let d = 0;
      if (cy > 0 && open.has(`v:${cx},${cy - 1}`)) d |= DOOR_TOP;
      if (cx < cols - 1 && open.has(`h:${cx},${cy}`)) d |= DOOR_RIGHT;
      if (cy < rows - 1 && open.has(`v:${cx},${cy}`)) d |= DOOR_BOTTOM;
      if (cx > 0 && open.has(`h:${cx - 1},${cy}`)) d |= DOOR_LEFT;
      doors.set(chunkKey(cx, cy), d);
    }
  }
  return doors;
}

// A fully-fresh connected maze (no pinned edges). Most rooms get 1–3 doors, never sealed.
export function mazeDoors(cols: number, rows: number, rng: () => number): Map<string, number> {
  return mazeDoorsConstrained(cols, rows, rng, new Set(), new Set());
}

// Every chunk key a player at (px,py) keeps stable: the chunks their VIEW rect overlaps,
// grown by MARGIN chunks on every side, clamped to the world grid.
export function viewportChunkKeys(px: number, py: number, margin = MARGIN): string[] {
  const left = px - VIEW.w / 2;
  const right = px + VIEW.w / 2;
  const top = py - VIEW.h / 2;
  const bottom = py + VIEW.h / 2;

  const cx0 = clampInt(Math.floor(left / CHUNK.w) - margin, 0, GRID.cols - 1);
  const cx1 = clampInt(Math.floor(right / CHUNK.w) + margin, 0, GRID.cols - 1);
  const cy0 = clampInt(Math.floor(top / CHUNK.h) - margin, 0, GRID.rows - 1);
  const cy1 = clampInt(Math.floor(bottom / CHUNK.h) + margin, 0, GRID.rows - 1);

  const keys: string[] = [];
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) keys.push(chunkKey(cx, cy));
  }
  return keys;
}
