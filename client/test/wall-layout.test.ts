import { describe, expect, it } from "vitest";
import { LOCK_SIZE, layoutLocks, wallWidthFor } from "../src/game/wall-layout";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `lock-${i}-${(i * 7919).toString(36)}`);

describe("layoutLocks", () => {
  it("layoutLocks is deterministic for same ids", () => {
    const a = ids(50);
    expect(layoutLocks(a, 800)).toEqual(layoutLocks([...a], 800));
  });

  it("keeps existing locks in place when more ids are appended", () => {
    const a = ids(40);
    const w = wallWidthFor(200);
    expect(layoutLocks([...a, ...ids(100).slice(40)], w).slice(0, 40)).toEqual(layoutLocks(a, w));
  });

  it("no two locks overlap more than 50%", () => {
    const n = 1000;
    const pts = layoutLocks(ids(n), wallWidthFor(n));
    expect(pts).toHaveLength(n);
    const sorted = pts.map((p) => p).sort((p, q) => p.x - q.x);
    let worst = 0;
    for (let i = 0; i < sorted.length; i++)
      for (let j = i + 1; j < sorted.length && sorted[j]!.x - sorted[i]!.x < LOCK_SIZE; j++) {
        const ox = LOCK_SIZE - Math.abs(sorted[i]!.x - sorted[j]!.x);
        const oy = LOCK_SIZE - Math.abs(sorted[i]!.y - sorted[j]!.y);
        if (ox > 0 && oy > 0) worst = Math.max(worst, (ox * oy) / (LOCK_SIZE * LOCK_SIZE));
      }
    expect(worst).toBeLessThanOrEqual(0.5);
  });

  it("stays within the wall width and the railing band", () => {
    const w = wallWidthFor(300);
    for (const p of layoutLocks(ids(300), w)) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(w);
      expect(p.y).toBeGreaterThanOrEqual(236);
      expect(p.y).toBeLessThanOrEqual(272);
    }
  });
});
