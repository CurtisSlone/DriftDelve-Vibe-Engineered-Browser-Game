// Pure monster-AI helpers. No Colyseus, no RNG, no I/O — just the geometry of "who's the
// nearest target, and which way is it?" so the chase logic is unit-testable. The room owns
// the wander randomness and the integration; these are the deterministic decisions.
//
// This is hard-coded behaviour on purpose: enemy steering is deterministic, so it's plain math —
// NOT a model call.

export const MONSTER_CHASE_RADIUS = 120; // px — a monster this close to a player gives chase
export const MONSTER_WANDER_SPEED = 45; // px/s when drifting aimlessly
export const MONSTER_CHASE_SPEED = 110; // px/s when hunting (< player's 160, so you can outrun it)

export interface Pt {
  x: number;
  y: number;
}

// The nearest point within `radius` of `from`, or null if none are in range. Inclusive of
// the boundary. Used to pick which player (if any) a monster should chase.
export function nearestWithin(from: Pt, points: Pt[], radius: number): Pt | null {
  let best: Pt | null = null;
  let bestSq = radius * radius;
  for (const p of points) {
    const dx = p.x - from.x;
    const dy = p.y - from.y;
    const sq = dx * dx + dy * dy;
    if (sq <= bestSq) {
      bestSq = sq;
      best = p;
    }
  }
  return best;
}

// Unit vector pointing from `from` toward `to` (zero vector if they coincide).
export function towards(from: Pt, to: Pt): Pt {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  return len === 0 ? { x: 0, y: 0 } : { x: dx / len, y: dy / len };
}
