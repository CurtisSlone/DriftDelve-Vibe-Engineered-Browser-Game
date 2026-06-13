// Pure movement simulation. No Colyseus, no I/O — just math, so it's unit-testable
// (recipe Stage 3: "simulation as pure functions, Actors render the result").
// The SERVER runs this; the client only renders the positions it produces.

import { WORLD } from "./chunks.js";

export interface Vec2 {
  x: number;
  y: number;
}

// What a player is pressing this tick. The server trusts the booleans, nothing else —
// it computes the resulting position itself, so the client can't claim a position.
export interface Input {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

export const NO_INPUT: Input = { up: false, down: false, left: false, right: false };

// The play area is now the whole chunk world (Stage 4 drift): players and monsters roam it
// and the camera follows. Clamping (below) keeps them inside the world's outer walls.
export const ARENA = WORLD;
export const PLAYER_SPEED = 160; // px per second
export const PLAYER_HALF = 10; // half of the 20px player square, for wall clamping

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// Clamp any position inside the arena walls (used by both players and monsters).
export function clampToArena(pos: Vec2): Vec2 {
  return {
    x: clamp(pos.x, PLAYER_HALF, ARENA.w - PLAYER_HALF),
    y: clamp(pos.y, PLAYER_HALF, ARENA.h - PLAYER_HALF),
  };
}

// Advance a position by one tick of `dt` seconds given the held input. Diagonals are
// normalized so you don't move faster corner-wards, and the player is clamped inside the
// arena walls. Deterministic: same inputs in → same position out (that's what makes it testable).
export function stepPosition(pos: Vec2, input: Input, dt: number): Vec2 {
  let dx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  let dy = (input.down ? 1 : 0) - (input.up ? 1 : 0);

  if (dx !== 0 && dy !== 0) {
    dx *= Math.SQRT1_2;
    dy *= Math.SQRT1_2;
  }

  return {
    x: clamp(pos.x + dx * PLAYER_SPEED * dt, PLAYER_HALF, ARENA.w - PLAYER_HALF),
    y: clamp(pos.y + dy * PLAYER_SPEED * dt, PLAYER_HALF, ARENA.h - PLAYER_HALF),
  };
}
