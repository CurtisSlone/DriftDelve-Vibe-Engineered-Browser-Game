// Pure axis-aligned bounding-box collision. No Colyseus, no I/O — just geometry, so the
// room's hit detection is unit-testable (recipe Stage 3: simulation as pure functions).

// A box centered at (x, y) with full width/height w/h (NOT top-left origin).
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

// True when two center-origin boxes overlap. Edge-touching (gap exactly 0) counts as a
// miss, so adjacent things don't register a phantom hit.
export function aabbOverlap(a: Box, b: Box): boolean {
  return Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;
}

// Move `box` toward `to`, resolving against solid obstacles one axis at a time (so you slide
// along a wall instead of sticking to it). Solids the box ALREADY overlaps are ignored — if a
// monster walks into you, you can still walk back out instead of getting frozen inside it.
export function slideMove(box: Box, to: { x: number; y: number }, solids: Box[]): { x: number; y: number } {
  const blockers = solids.filter((s) => !aabbOverlap(box, s));
  let x = box.x;
  let y = box.y;
  // try the X move, then the Y move from the resolved X — that's what gives sliding
  if (!blockers.some((s) => aabbOverlap({ x: to.x, y: box.y, w: box.w, h: box.h }, s))) x = to.x;
  if (!blockers.some((s) => aabbOverlap({ x, y: to.y, w: box.w, h: box.h }, s))) y = to.y;
  return { x, y };
}
