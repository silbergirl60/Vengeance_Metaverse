import { afterEach, describe, expect, it, vi } from "vitest";
import { drawSpeciesPreview } from "../src/game/sprite-preview";

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(v: string) { this.url = v; queueMicrotask(() => this.onload?.()); }
  url = "";
}

function fakeCanvas() {
  const put: ImageData[] = [];
  const ctx = {
    imageSmoothingEnabled: true,
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray([0xff, 0, 0xff, 255]), width: 1, height: 1, colorSpace: "srgb" }),
    putImageData: (img: ImageData) => put.push(img),
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
  return { canvas, ctx, put };
}

afterEach(() => vi.unstubAllGlobals());

describe("drawSpeciesPreview", () => {
  it("draws idle frame 0 of the species sheet recoloured to the hanbok colour", async () => {
    vi.stubGlobal("Image", FakeImage);
    const { canvas, ctx, put } = fakeCanvas();
    expect(await drawSpeciesPreview(canvas, "mouse", "jjok")).toBe(true);
    const [img, ...rect] = ctx.drawImage.mock.calls[0];
    expect((img as FakeImage).url).toMatch(/sprites\/mouse\.png$/);
    expect(rect).toEqual([0, 0, 32, 32, 0, 0, 32, 32]);
    expect(Array.from(put[0].data)).toEqual([0x2f, 0x4f, 0x8f, 255]);
  });
  it("returns false when canvas 2d is unavailable", async () => {
    const canvas = { getContext: () => null } as unknown as HTMLCanvasElement;
    expect(await drawSpeciesPreview(canvas, "bird", "dahong")).toBe(false);
  });
});
