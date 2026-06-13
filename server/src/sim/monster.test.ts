import { describe, expect, it } from "vitest";
import { MONSTER_CHASE_RADIUS, nearestWithin, type Pt, towards } from "./monster.js";

describe("nearestWithin", () => {
  const here: Pt = { x: 100, y: 100 };

  it("returns null when nothing is in range", () => {
    expect(nearestWithin(here, [{ x: 500, y: 500 }], MONSTER_CHASE_RADIUS)).toBeNull();
  });

  it("returns null for an empty list", () => {
    expect(nearestWithin(here, [], MONSTER_CHASE_RADIUS)).toBeNull();
  });

  it("picks the nearest of several in range", () => {
    const near = { x: 130, y: 100 }; // 30 away
    const far = { x: 100, y: 200 }; // 100 away
    expect(nearestWithin(here, [far, near], MONSTER_CHASE_RADIUS)).toEqual(near);
  });

  it("includes a point exactly on the radius boundary", () => {
    expect(nearestWithin(here, [{ x: 100 + MONSTER_CHASE_RADIUS, y: 100 }], MONSTER_CHASE_RADIUS)).not.toBeNull();
  });
});

describe("towards", () => {
  it("returns a unit vector", () => {
    const v = towards({ x: 0, y: 0 }, { x: 3, y: 4 });
    expect(Math.hypot(v.x, v.y)).toBeCloseTo(1, 6);
    expect(v).toEqual({ x: 0.6, y: 0.8 });
  });

  it("returns zero when the points coincide (no divide-by-zero)", () => {
    expect(towards({ x: 5, y: 5 }, { x: 5, y: 5 })).toEqual({ x: 0, y: 0 });
  });
});
