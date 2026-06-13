import { describe, expect, it } from "vitest";
import { aabbOverlap } from "./collision.js";
import {
  CHUNK,
  chunkKey,
  chunkWalls,
  DOOR_BOTTOM,
  DOOR_LEFT,
  DOOR_RIGHT,
  DOOR_TOP,
  GRID,
  mazeDoors,
  mazeDoorsConstrained,
  viewportChunkKeys,
  worldToChunk,
} from "./chunks.js";

// deterministic RNG so maze tests are reproducible
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("worldToChunk / chunkKey", () => {
  it("maps a world point to its chunk", () => {
    expect(worldToChunk(330, 10)).toEqual({ cx: 1, cy: 0 });
    expect(worldToChunk(0, 0)).toEqual({ cx: 0, cy: 0 });
  });
  it("formats a stable key", () => {
    expect(chunkKey(2, 3)).toBe("2,3");
  });
});

describe("viewportChunkKeys", () => {
  it("covers the viewport plus a 1-chunk margin, clamped to the world", () => {
    // top-left corner: clamps to 0 on the low side, extends a margin on the high side
    const keys = viewportChunkKeys(160, 160);
    expect(keys).toContain("0,0");
    expect(keys).toContain("2,2"); // viewport edge + margin
    expect(keys).not.toContain("3,0"); // out of view+margin
    expect(keys).not.toContain("4,3"); // far corner — definitely not stable
  });

  it("never emits out-of-bounds chunk keys", () => {
    const keys = viewportChunkKeys(0, 0);
    for (const k of keys) {
      const [cx, cy] = k.split(",").map(Number);
      expect(cx).toBeGreaterThanOrEqual(0);
      expect(cy).toBeGreaterThanOrEqual(0);
      expect(cx).toBeLessThan(GRID.cols);
      expect(cy).toBeLessThan(GRID.rows);
    }
  });

  it("returns unique keys", () => {
    const keys = viewportChunkKeys(800, 640);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("chunkWalls", () => {
  const dot = (x: number, y: number) => ({ x, y, w: 2, h: 2 }); // a tiny probe box
  const insideAnyWall = (walls: ReturnType<typeof chunkWalls>, x: number, y: number) =>
    walls.some((w) => aabbOverlap(dot(x, y), w));

  it("opens a centered doorway only on edges whose door bit is set", () => {
    const ox = 1 * CHUNK.w;
    const oy = 1 * CHUNK.h;
    const w = chunkWalls(1, 1, DOOR_TOP | DOOR_LEFT); // top + left open; right + bottom closed
    expect(insideAnyWall(w, ox + 16, oy + 16)).toBe(true); // corner is always wall
    expect(insideAnyWall(w, ox + CHUNK.w / 2, oy + 16)).toBe(false); // top doorway — open
    expect(insideAnyWall(w, ox + 16, oy + CHUNK.h / 2)).toBe(false); // left doorway — open
    expect(insideAnyWall(w, ox + CHUNK.w - 16, oy + CHUNK.h / 2)).toBe(true); // right closed — wall
    expect(insideAnyWall(w, ox + CHUNK.w / 2, oy + CHUNK.h - 16)).toBe(true); // bottom closed — wall
  });

  it("a chunk with no doors is fully sealed", () => {
    const w = chunkWalls(2, 2, 0);
    const ox = 2 * CHUNK.w;
    const oy = 2 * CHUNK.h;
    expect(insideAnyWall(w, ox + CHUNK.w / 2, oy + 16)).toBe(true); // even the center is wall
  });
});

describe("mazeDoors", () => {
  const reachableCount = (doors: Map<string, number>, cols: number, rows: number) => {
    const seen = new Set<string>(["0,0"]);
    const stack = ["0,0"];
    while (stack.length) {
      const k = stack.pop() as string;
      const [cx, cy] = k.split(",").map(Number);
      const d = doors.get(k) ?? 0;
      const step = (nk: string, bit: number) => {
        if (d & bit && !seen.has(nk)) {
          seen.add(nk);
          stack.push(nk);
        }
      };
      if (cy > 0) step(`${cx},${cy - 1}`, DOOR_TOP);
      if (cx < cols - 1) step(`${cx + 1},${cy}`, DOOR_RIGHT);
      if (cy < rows - 1) step(`${cx},${cy + 1}`, DOOR_BOTTOM);
      if (cx > 0) step(`${cx - 1},${cy}`, DOOR_LEFT);
    }
    return seen.size;
  };

  it("connects every room (no sealed/unreachable rooms) — across many seeds", () => {
    const { cols, rows } = GRID;
    for (let seed = 1; seed <= 50; seed++) {
      const doors = mazeDoors(cols, rows, mulberry32(seed));
      expect(reachableCount(doors, cols, rows)).toBe(cols * rows);
    }
  });

  it("doors are symmetric between neighbours (no half-doorways)", () => {
    const { cols, rows } = GRID;
    const doors = mazeDoors(cols, rows, mulberry32(7));
    for (let cy = 0; cy < rows; cy++) {
      for (let cx = 0; cx < cols; cx++) {
        const d = doors.get(chunkKey(cx, cy)) ?? 0;
        if (cx < cols - 1) {
          const right = doors.get(chunkKey(cx + 1, cy)) ?? 0;
          expect(!!(d & DOOR_RIGHT)).toBe(!!(right & DOOR_LEFT));
        }
        if (cy < rows - 1) {
          const below = doors.get(chunkKey(cx, cy + 1)) ?? 0;
          expect(!!(d & DOOR_BOTTOM)).toBe(!!(below & DOOR_TOP));
        }
      }
    }
  });

  it("isn't open on all four sides everywhere (there's variety)", () => {
    const doors = mazeDoors(GRID.cols, GRID.rows, mulberry32(3));
    const popcount = (n: number) => ((n & 1) + ((n >> 1) & 1) + ((n >> 2) & 1) + ((n >> 3) & 1));
    const counts = [...doors.values()].map(popcount);
    expect(Math.min(...counts)).toBeLessThan(4); // at least one room has < 4 doors
    expect(counts.some((c) => c <= 2)).toBe(true); // and plenty are sparse
  });
});

describe("mazeDoorsConstrained (drifting walls)", () => {
  const reachableCount = (doors: Map<string, number>, cols: number, rows: number) => {
    const seen = new Set<string>(["0,0"]);
    const stack = ["0,0"];
    while (stack.length) {
      const k = stack.pop() as string;
      const [cx, cy] = k.split(",").map(Number);
      const d = doors.get(k) ?? 0;
      const step = (nk: string, bit: number) => {
        if (d & bit && !seen.has(nk)) {
          seen.add(nk);
          stack.push(nk);
        }
      };
      if (cy > 0) step(`${cx},${cy - 1}`, DOOR_TOP);
      if (cx < cols - 1) step(`${cx + 1},${cy}`, DOOR_RIGHT);
      if (cy < rows - 1) step(`${cx},${cy + 1}`, DOOR_BOTTOM);
      if (cx > 0) step(`${cx - 1},${cy}`, DOOR_LEFT);
    }
    return seen.size;
  };

  it("stays connected even with pinned edges, across many seeds", () => {
    const { cols, rows } = GRID;
    const fixedOpen = new Set(["h:0,0", "v:1,1"]);
    const fixedClosed = new Set(["h:2,2", "v:3,3", "h:0,1"]);
    for (let seed = 1; seed <= 40; seed++) {
      const doors = mazeDoorsConstrained(cols, rows, mulberry32(seed), fixedOpen, fixedClosed);
      expect(reachableCount(doors, cols, rows)).toBe(cols * rows); // never seals a region
      // pinned-open edge is honoured (its two chunks keep that doorway)
      expect(!!(doors.get("0,0")! & DOOR_RIGHT)).toBe(true);
      expect(!!(doors.get("1,0")! & DOOR_LEFT)).toBe(true);
    }
  });
});
