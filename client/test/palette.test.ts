import { describe, expect, it } from "vitest";
import { HANBOK_HEX, KEY_MAIN, KEY_SHADE, recolor, shadeOf } from "../src/game/palette";

const img = (px: number[][]): ImageData => {
  const data = new Uint8ClampedArray(px.flat());
  return { data, width: px.length, height: 1, colorSpace: "srgb" } as ImageData;
};

describe("recolor", () => {
  it("recolor maps #FF00FF → #D94A3D for dahong and leaves other pixels unchanged", () => {
    const src = img([
      [0xff, 0x00, 0xff, 255],
      [0xb0, 0x00, 0xb0, 255],
      [0x12, 0x34, 0x56, 255],
      [0xff, 0x00, 0xff, 0],
    ]);
    const out = recolor(src, "dahong");
    const px = (i: number) => Array.from(out.data.slice(i * 4, i * 4 + 4));
    expect(px(0)).toEqual([0xd9, 0x4a, 0x3d, 255]);
    expect(px(1)).toEqual([Math.round(0xd9 * 0.72), Math.round(0x4a * 0.72), Math.round(0x3d * 0.72), 255]);
    expect(px(2)).toEqual([0x12, 0x34, 0x56, 255]);
    expect(px(3)[3]).toBe(0); // transparent pixels stay transparent
    expect(Array.from(src.data.slice(0, 4))).toEqual([0xff, 0x00, 0xff, 255]); // input not mutated
    expect(out.width).toBe(4);
  });
  it("uses the global hanbok hex values and a 72% shadow", () => {
    expect(HANBOK_HEX).toEqual({ dahong: "#D94A3D", jjok: "#2F4F8F", songhwa: "#E8C547", yeondu: "#8DBF5A", bunhong: "#E79BB0" });
    expect(KEY_MAIN).toEqual([0xff, 0x00, 0xff]);
    expect(KEY_SHADE).toEqual([0xb0, 0x00, 0xb0]);
    expect(shadeOf("jjok")).toEqual([Math.round(0x2f * 0.72), Math.round(0x4f * 0.72), Math.round(0x8f * 0.72)]);
  });
});
