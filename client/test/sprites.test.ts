/// <reference types="node" />
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";

const DIR = join(__dirname, "../public/sprites");
const dims = (f: string) => {
  const p = PNG.sync.read(readFileSync(join(DIR, f)));
  return [p.width, p.height];
};

describe("generated sprites", () => {
  it("generated bird.png and mouse.png are 128x64 (4 cols x 2 rows of 32px)", () => {
    expect(dims("bird.png")).toEqual([128, 64]);
    expect(dims("mouse.png")).toEqual([128, 64]);
  });
  it("other sheets have the documented sizes", () => {
    expect(dims("campfire.png")).toEqual([192, 48]);
    expect(dims("lock.png")).toEqual([12, 12]);
    expect(dims("bg-campfire.png")).toEqual([640, 360]);
    expect(dims("bg-wall.png")).toEqual([640, 360]);
    expect(dims("emotes.png")).toEqual([80, 16]);
  });
  it("total size of client/public/sprites < 300KB", () => {
    const total = readdirSync(DIR).reduce((s, f) => s + statSync(join(DIR, f)).size, 0);
    expect(total).toBeLessThan(300 * 1024);
  });
});
