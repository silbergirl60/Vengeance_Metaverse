import { describe, expect, it } from "vitest";
import { INTERP_DELAY_MS, interpolate, pushSample } from "../src/game/interp";

describe("interpolate", () => {
  it("interpolate halfway between samples at t=150ms behind", () => {
    const samples = [
      { t: 1000, x: 0, y: 0 },
      { t: 1100, x: 100, y: 50 },
    ];
    const now = 1050 + INTERP_DELAY_MS;
    expect(INTERP_DELAY_MS).toBe(150);
    expect(interpolate(samples, now - INTERP_DELAY_MS)).toEqual({ x: 50, y: 25 });
  });
  it("uses the last value when samples run out, and the first before they start", () => {
    const samples = [
      { t: 0, x: 1, y: 2 },
      { t: 100, x: 3, y: 4 },
    ];
    expect(interpolate(samples, 500)).toEqual({ x: 3, y: 4 });
    expect(interpolate(samples, -50)).toEqual({ x: 1, y: 2 });
    expect(interpolate([{ t: 0, x: 7, y: 8 }], 999)).toEqual({ x: 7, y: 8 });
  });
  it("pushSample keeps a bounded buffer and re-anchors after an idle gap (no slow drift)", () => {
    const buf = [{ t: 0, x: 10, y: 10 }];
    pushSample(buf, { t: 5000, x: 20, y: 10 }, 4);
    // a copy of the old position just before the new sample, so movement starts from rest
    expect(buf.slice(-2)).toEqual([
      { t: 4900, x: 10, y: 10 },
      { t: 5000, x: 20, y: 10 },
    ]);
    for (let i = 1; i <= 10; i++) pushSample(buf, { t: 5000 + i * 100, x: i, y: i }, 4);
    expect(buf).toHaveLength(4);
    expect(buf[3]).toEqual({ t: 6000, x: 10, y: 10 });
  });
});
