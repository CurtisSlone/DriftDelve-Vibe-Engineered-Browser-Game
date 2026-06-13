import { describe, expect, it } from "vitest";
import { archetypeWeights, type DirectorState, pickArchetype } from "./director.js";

const DEN = 1;
const NOOK = 3;
const SHRINE = 4;
const state = (hearts: number, score: number): DirectorState => ({ hearts, maxHearts: 3, score });

// fixed rng for reproducible distribution sampling
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("archetypeWeights", () => {
  it("leans dangerous when healthy and deep (den outweighs shrine)", () => {
    const w = archetypeWeights(state(3, 30));
    expect(w[DEN]).toBeGreaterThan(w[SHRINE]);
  });

  it("leans merciful near death (shrine outweighs den)", () => {
    const w = archetypeWeights(state(1, 30));
    expect(w[SHRINE]).toBeGreaterThan(w[DEN]);
  });

  it("never produces a negative weight", () => {
    for (const hp of [0, 1, 2, 3]) {
      for (const sc of [0, 10, 50]) {
        expect(archetypeWeights(state(hp, sc)).every((x) => x >= 0)).toBe(true);
      }
    }
  });
});

describe("pickArchetype", () => {
  it("only ever returns a valid archetype index", () => {
    const rng = mulberry32(1);
    for (let i = 0; i < 500; i++) {
      const a = pickArchetype(state(2, 10), rng);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(5);
    }
  });

  it("never returns the avoided archetype (re-roll is always a change)", () => {
    const rng = mulberry32(2);
    for (let i = 0; i < 500; i++) {
      expect(pickArchetype(state(3, 5), rng, DEN)).not.toBe(DEN);
    }
  });

  it("at low health, mercy rooms (shrine/treasure) dominate the sample", () => {
    const rng = mulberry32(7);
    let mercy = 0;
    let danger = 0;
    for (let i = 0; i < 2000; i++) {
      const a = pickArchetype(state(1, 20), rng);
      if (a === SHRINE || a === NOOK) mercy++;
      if (a === DEN || a === 2) danger++;
    }
    expect(mercy).toBeGreaterThan(danger);
  });
});
