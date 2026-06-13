import { describe, expect, it } from "vitest";
import { ARENA, type Input, NO_INPUT, PLAYER_HALF, PLAYER_SPEED, stepPosition } from "./movement.js";

const held = (over: Partial<Input>): Input => ({ ...NO_INPUT, ...over });

describe("stepPosition", () => {
  it("stays put with no input", () => {
    expect(stepPosition({ x: 100, y: 100 }, NO_INPUT, 1)).toEqual({ x: 100, y: 100 });
  });

  it("moves right at PLAYER_SPEED px/s", () => {
    expect(stepPosition({ x: 100, y: 100 }, held({ right: true }), 1)).toEqual({
      x: 100 + PLAYER_SPEED,
      y: 100,
    });
  });

  it("normalizes diagonals so corner movement isn't faster", () => {
    const straight = stepPosition({ x: 100, y: 100 }, held({ right: true }), 1).x - 100;
    const diag = stepPosition({ x: 100, y: 100 }, held({ right: true, down: true }), 1);
    const dist = Math.hypot(diag.x - 100, diag.y - 100);
    expect(dist).toBeCloseTo(straight, 5); // diagonal speed == straight-line speed
  });

  it("clamps to the arena walls (can't walk through the right edge)", () => {
    const atEdge = stepPosition({ x: ARENA.w - PLAYER_HALF, y: 100 }, held({ right: true }), 10);
    expect(atEdge.x).toBe(ARENA.w - PLAYER_HALF);
  });

  it("clamps to the top-left corner", () => {
    const corner = stepPosition({ x: 0, y: 0 }, held({ up: true, left: true }), 10);
    expect(corner).toEqual({ x: PLAYER_HALF, y: PLAYER_HALF });
  });
});
