import { describe, expect, it } from "vitest";
import { aabbOverlap, type Box, slideMove } from "./collision.js";

const box = (x: number, y: number, w = 20, h = 20): Box => ({ x, y, w, h });

describe("aabbOverlap", () => {
  it("overlaps when centers coincide", () => {
    expect(aabbOverlap(box(100, 100), box(100, 100))).toBe(true);
  });

  it("overlaps when partially intersecting", () => {
    expect(aabbOverlap(box(100, 100), box(115, 100))).toBe(true); // gap 15 < (10+10)
  });

  it("misses when clearly apart", () => {
    expect(aabbOverlap(box(100, 100), box(200, 100))).toBe(false);
  });

  it("counts exact edge-touching as a miss (no phantom hits)", () => {
    // centers 20 apart, half-widths 10+10 = 20 → touching, not overlapping
    expect(aabbOverlap(box(100, 100), box(120, 100))).toBe(false);
  });

  it("misses when apart on the Y axis even if X overlaps", () => {
    expect(aabbOverlap(box(100, 100), box(100, 200))).toBe(false);
  });

  it("handles different box sizes", () => {
    // a 20px player and a 34px hazard overlap when centers are 25 apart (< (10+17)=27)
    expect(aabbOverlap(box(100, 100, 20, 20), box(125, 100, 34, 34))).toBe(true);
  });
});

describe("slideMove", () => {
  it("moves freely when nothing blocks", () => {
    expect(slideMove(box(100, 100), { x: 130, y: 100 }, [])).toEqual({ x: 130, y: 100 });
  });

  it("blocks the X move into a solid but slides along Y", () => {
    const wall = box(130, 100); // solid directly to the right
    // try to move diagonally into it: X is blocked, Y still goes through
    expect(slideMove(box(100, 100), { x: 125, y: 130 }, [wall])).toEqual({ x: 100, y: 130 });
  });

  it("cannot pass through a solid with realistic small steps (no tunneling)", () => {
    // the real loop moves ~2.7px/tick; walk right in 3px steps toward a wall and we should
    // stop against it, never crossing (destination-checking is safe at these step sizes)
    const wall = box(140, 100);
    let p = box(100, 100);
    for (let i = 0; i < 60; i++) {
      p = { ...p, ...slideMove(p, { x: p.x + 3, y: p.y }, [wall]) };
    }
    expect(p.x).toBeLessThan(140); // never crossed the wall's center
    expect(aabbOverlap(p, wall)).toBe(false); // and isn't overlapping it
    expect(p.x).toBeGreaterThan(110); // but did get blocked up close
  });

  it("lets you escape a solid that's already overlapping you", () => {
    const onTop = box(100, 100); // a monster sitting on the player
    // moving away should be allowed even though we start overlapped
    expect(slideMove(box(100, 100), { x: 70, y: 100 }, [onTop])).toEqual({ x: 70, y: 100 });
  });
});
