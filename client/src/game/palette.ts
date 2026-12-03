import type { HanbokColor } from "@shared/types";

/** Key colors painted into every hanbok area of the generated sprites (scripts/gen-sprites.ts). */
export const KEY_MAIN = [0xff, 0x00, 0xff] as const;
export const KEY_SHADE = [0xb0, 0x00, 0xb0] as const;
export const SHADE_FACTOR = 0.72;

export const HANBOK_HEX: Record<HanbokColor, string> = {
  dahong: "#D94A3D",
  jjok: "#2F4F8F",
  songhwa: "#E8C547",
  yeondu: "#8DBF5A",
  bunhong: "#E79BB0",
};

type RGB = [number, number, number];
const rgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
export const mainOf = (c: HanbokColor): RGB => rgb(HANBOK_HEX[c]);
export const shadeOf = (c: HanbokColor): RGB => mainOf(c).map((v) => Math.round(v * SHADE_FACTOR)) as RGB;

const is = (d: Uint8ClampedArray, i: number, k: readonly number[]) => d[i] === k[0] && d[i + 1] === k[1] && d[i + 2] === k[2];

/** Returns a copy of `img` with the two key colors swapped for the hanbok color and its 72% shadow. */
export function recolor(img: ImageData, color: HanbokColor): ImageData {
  const d = new Uint8ClampedArray(img.data);
  const main = mainOf(color), shade = shadeOf(color);
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const to = is(d, i, KEY_MAIN) ? main : is(d, i, KEY_SHADE) ? shade : null;
    if (to) { d[i] = to[0]; d[i + 1] = to[1]; d[i + 2] = to[2]; }
  }
  return typeof ImageData === "function"
    ? new ImageData(d, img.width, img.height)
    : ({ data: d, width: img.width, height: img.height, colorSpace: "srgb" } as ImageData);
}
