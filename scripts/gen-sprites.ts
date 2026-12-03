/**
 * Generates every pixel-art PNG in client/public/sprites/ from the char-map art below.
 * Run: `npm run sprites` (optional `--preview <dir>` writes ×6 upscaled previews, incl. all 5 recolors).
 *
 * All art here is original. Hanbok areas use the key colors KEY_MAIN #FF00FF / KEY_SHADE #B000B0,
 * which the client swaps at runtime with `recolor()` (client/src/game/palette.ts).
 */
import { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { PNG } from "pngjs";
import { HANBOK_HEX, KEY_MAIN, KEY_SHADE, recolor } from "../client/src/game/palette.ts";
import type { HanbokColor } from "@shared/types";

// ───────────────────────────── image helpers ─────────────────────────────

type RGBA = readonly [number, number, number, number];
type Palette = Record<string, RGBA>;

const hex = (h: string, a = 255): RGBA => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), a];

class Img {
  readonly data: Uint8ClampedArray;
  constructor(readonly width: number, readonly height: number) {
    this.data = new Uint8ClampedArray(width * height * 4);
  }
  inside(x: number, y: number) { return x >= 0 && y >= 0 && x < this.width && y < this.height; }
  alpha(x: number, y: number) { return this.inside(x, y) ? this.data[(y * this.width + x) * 4 + 3] : 0; }
  get(x: number, y: number): RGBA {
    const i = (y * this.width + x) * 4, d = this.data;
    return [d[i], d[i + 1], d[i + 2], d[i + 3]];
  }
  set(x: number, y: number, c: RGBA) {
    if (!this.inside(x, y) || c[3] === 0) return;
    const i = (y * this.width + x) * 4;
    if (c[3] === 255) { this.data.set(c, i); return; }
    const a = c[3] / 255, d = this.data; // simple "over" blend for translucent overlays
    for (let k = 0; k < 3; k++) d[i + k] = Math.round(d[i + k] * (1 - a) + c[k] * a);
    d[i + 3] = Math.max(d[i + 3], c[3]);
  }
  rect(x: number, y: number, w: number, h: number, c: RGBA) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, c);
  }
  /** Draw `src` with its top-left at (dx, dy); transparent pixels are skipped. */
  blit(src: Img, dx: number, dy: number) {
    for (let y = 0; y < src.height; y++) for (let x = 0; x < src.width; x++) if (src.alpha(x, y)) this.set(dx + x, dy + y, src.get(x, y));
  }
}

/** Paint a char-map: one char per pixel, '.' and ' ' are transparent, every other char must be in `pal`. */
function stamp(img: Img, rows: readonly string[], pal: Palette, ox = 0, oy = 0) {
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch === "." || ch === " ") continue;
      const c = pal[ch];
      if (!c) throw new Error(`palette has no '${ch}' (row ${y}: "${row}")`);
      img.set(ox + x, oy + y, c);
    }
  });
}

function fromMap(rows: readonly string[], pal: Palette): Img {
  const img = new Img(Math.max(...rows.map((r) => r.length)), rows.length);
  stamp(img, rows, pal);
  return img;
}

/** 1px outline on transparent pixels that touch an opaque one (4-neighbourhood keeps corners soft). */
function outline(img: Img, c: RGBA) {
  const add: [number, number][] = [];
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++)
      if (!img.alpha(x, y) && (img.alpha(x - 1, y) || img.alpha(x + 1, y) || img.alpha(x, y - 1) || img.alpha(x, y + 1))) add.push([x, y]);
  for (const [x, y] of add) img.set(x, y, c);
}


/** Lay frames out as a grid sheet; `null` leaves the cell empty. */
function sheet(rows: (Img | null)[][], fw: number, fh: number, cols: number): Img {
  const out = new Img(fw * cols, fh * rows.length);
  rows.forEach((row, j) => row.forEach((f, i) => f && out.blit(f, i * fw, j * fh)));
  return out;
}

function crop(img: Img, x0: number, y0: number, w: number, h: number): Img {
  const out = new Img(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (img.alpha(x0 + x, y0 + y)) out.set(x, y, img.get(x0 + x, y0 + y));
  return out;
}

function flipX(img: Img): Img {
  const out = new Img(img.width, img.height);
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (img.alpha(x, y)) out.set(img.width - 1 - x, y, img.get(x, y));
  return out;
}

function upscale(img: Img, k: number, bg?: RGBA): Img {
  const out = new Img(img.width * k, img.height * k);
  if (bg) out.rect(0, 0, out.width, out.height, bg);
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (img.alpha(x, y)) out.rect(x * k, y * k, k, k, img.get(x, y));
  return out;
}

/**
 * Pixel art has few colours, so write an indexed (palette) PNG when possible: ~4× smaller than RGBA
 * for the dithered backgrounds. Falls back to pngjs RGBA if the image has more than 256 colours.
 */
function writePng(img: Img, path: string) {
  const index = new Map<number, number>();
  const px = new Uint32Array(img.width * img.height);
  const d = img.data;
  for (let i = 0; i < px.length; i++) {
    const a = d[i * 4 + 3];
    px[i] = a === 0 ? 0 : ((d[i * 4] << 24) | (d[i * 4 + 1] << 16) | (d[i * 4 + 2] << 8) | a) >>> 0;
    if (!index.has(px[i])) index.set(px[i], index.size);
  }
  if (index.size > 256) {
    const png = new PNG({ width: img.width, height: img.height });
    png.data = Buffer.from(d.buffer, d.byteOffset, d.byteLength);
    writeFileSync(path, PNG.sync.write(png, { colorType: 6, deflateLevel: 9 }));
    return;
  }
  const colors = [...index.keys()];
  const chunk = (type: string, body: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr.set([8, 3, 0, 0, 0], 8); // 8-bit, palette, deflate, no filter set, no interlace
  const plte = Buffer.from(colors.flatMap((c) => [c >>> 24, (c >>> 16) & 255, (c >>> 8) & 255]));
  const trns = Buffer.from(colors.map((c) => c & 255));
  const raw = Buffer.alloc((img.width + 1) * img.height);
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++) raw[y * (img.width + 1) + 1 + x] = index.get(px[y * img.width + x])!;
  writeFileSync(path, Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("PLTE", plte),
    chunk("tRNS", trns),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]));
}

/** Deterministic PRNG so regenerated PNGs are byte-identical. */
function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

// ───────────────────────────── shared palette ─────────────────────────────

const INK = hex("#2a1a14"); // outline: dark brown, never pure black
const HANBOK: Palette = {
  M: [...KEY_MAIN, 255], // 저고리 key colour (recoloured at runtime)
  S: [...KEY_SHADE, 255], // 저고리 shadow key
  c: hex("#fdfaf2"), // 동정 (white collar band)
  C: hex("#d9d2c4"),
  g: hex("#6b2348"), // 고름 / 끝동: deep 자주 (plum), readable on all five hanbok colours
  G: hex("#3c1227"),
  q: hex("#b0507c"), // 고름 highlight
  n: hex("#efe6d3"), // 치마/바지: neutral undyed cotton
  N: hex("#cbbd9f"),
  m: hex("#a3967c"),
  o: INK,
};

// ───────────────────────────── characters (32×32, facing right) ─────────────────────────────
// A frame = tail + legs + body(hanbok) + arm + hand + head, composed with a vertical bob, then outlined.
// Shared hanbok parts use HANBOK letters; 'o' draws an explicit inner ink line.

/** 저고리 + 치마, drawn at (7, 16): V-shaped 동정, 고름 bow on the chest, neutral skirt below. */
const BODY = [
  "...SSMMMMMMMMMSS..",
  "..SMcMMMMMMMMcMMS.",
  ".SMMMcMMMMMMcMMMMS",
  ".SMMMMcMMMMcMMMMMS",
  "SMMMMMMcccMMMMMMMS",
  "SMMMMMqgGgqMMMMMSS",
  "SSMMMMgqMqgMMSSS..",
  ".NnnnnnnGnGnnnnN..",
  ".NnnnnnnGnnGnnnN..",
  "NNnnnnnnnnnnnnnnN.",
  "NmNnnnnnnnnnnnnnN.",
  ".mmNNNNNNNNNNNNm..",
];
const BODY_AT = [7, 16] as const;

/** Front sleeve: wide curved 배래 ending in a 끝동 cuff; drawn at (18, 18) + swing. */
const ARM = [
  ".MMo..",
  "SMMMo.",
  "SMMMMo",
  "SSMMMo",
  ".oSggG",
  "..oo..",
];
const ARM_AT = [18, 18] as const;

interface Species {
  pal: Palette;
  head: string[];
  headAt: readonly [number, number];
  blink: { at: readonly [number, number]; rows: string[] };
  hand: string[]; // wing tip / paw poking out of the 끝동, drawn at handAt (+ swing)
  handAt: readonly [number, number];
  tail: string[];
  tailAt: readonly [number, number];
  /** Leg poses drawn at legsAt: [idle, walk0, walk1, walk2, walk3]. */
  legs: string[][];
  legsAt: readonly [number, number];
}

const BIRD: Species = {
  pal: {
    ...HANBOK,
    h: hex("#c98a5a"), // crown highlight
    b: hex("#9b5d36"), // crown brown
    B: hex("#6f3d22"),
    w: hex("#fbf1de"), // face cream
    W: hex("#e2cba8"),
    k: hex("#4a3328"), // cheek patch
    e: INK,
    i: hex("#ffffff"),
    r: hex("#f29a9a"), // blush
    y: hex("#f5a524"), // beak / feet
    Y: hex("#c66f12"),
  },
  // round sparrow head: head tuft, brown hood, round cream face, orange beak
  head: [
    ".........bB",
    "......hhbbbbbb",
    "....bhhhbbbbbbbb",
    "...bhhbbbbbbbbbbb",
    "..Bbhbbbbbbbbbbbbb",
    "..BBbbbbbbbbbbbbbb",
    ".BBbbbbbbbbbbbbbbbb",
    ".BBbbbbbbbbbbbiebbb",
    ".BBbbbbbbbbbbbeebbb",
    ".BBbbbbbbbbbbbeebbbyy",
    ".BBbbbbbbbwwwwwwwwwYY",
    "..BBbbbbwwwwwwwrrw",
    "..BBbbbwwwwwwwwwww",
    "...BbWwwwwwwwwwwW",
    "....oWwwwwwwwwWo",
    "....oooooooooooo",
  ],
  headAt: [6, 1],
  blink: { at: [19, 9], rows: ["ww", "oo", "ww"] },
  hand: ["bb.", "bBb", "Bb."],
  handAt: [24, 21],
  tail: ["BB..", "bBB.", ".bBB", "..bB"],
  tailAt: [3, 21],
  legs: [
    ["...y....y...", "..yYy..yYy.."],
    ["..y......y..", ".yYy....yYy."],
    ["....y..y....", "...yYyyYy..."],
    [".y......y...", "yYy....yYy.."],
    ["....y..y....", "...yYyyYy..."],
  ],
  legsAt: [9, 28],
};

const MOUSE: Species = {
  pal: {
    ...HANBOK,
    l: hex("#d8d3d0"), // fur highlight
    f: hex("#a9a1a0"), // fur
    F: hex("#7d7473"),
    w: hex("#f3efe9"), // muzzle
    W: hex("#d6cfc6"),
    p: hex("#f4a6b4"), // inner ear, nose, paws, tail
    P: hex("#d27488"),
    e: INK,
    i: hex("#ffffff"),
    r: hex("#f29a9a"),
  },
  // round grey head with two big round ears (pink inside) and a pink nose
  head: [
    "..FFFF.......FFFF",
    ".FfppPF.....FfppPF",
    ".FpPPpF.....FpPPpF",
    ".FfppfFlllllFfppfF",
    "..FffffflllllffffF",
    ".FffffflllllffffffF",
    ".FFffffffffffffffff",
    ".FFffffffffffffffff",
    ".FFffffffffffiefffw",
    ".FFffffffffffeefwwwwp",
    ".FFffffffffffeewwwwwP",
    "..FFfffffffwwwwrrwww",
    "..FFffffwwwwwwwwww",
    "...FFfffwwwwwwwwwW",
    "....oFFwwwwwwwwWo",
    "....oooooooooooo",
  ],
  headAt: [6, 1],
  blink: { at: [19, 9], rows: ["ff", "oo", "ff"] },
  hand: ["pP", "pp"],
  handAt: [24, 21],
  tail: [
    "..PP.....",
    ".P..P....",
    ".P.......",
    ".P.......",
    "..P......",
    "..P......",
    "...P.....",
    "....PP...",
    "......PPP",
  ],
  tailAt: [0, 17],
  legs: [
    ["..pPp..pPp..", ".PPPp..PPPp."],
    [".pPp....pPp.", "PPPp....PPPp"],
    ["...pPppPp...", "..PPPpPPPp.."],
    ["pPp....pPp..", "PPp...PPPp.."],
    ["...pPppPp...", "..PPPpPPPp.."],
  ],
  legsAt: [9, 28],
};

interface Pose { bob: number; legs: number; blink: boolean; swing: number }
const IDLE: Pose[] = [
  { bob: 0, legs: 0, blink: false, swing: 0 },
  { bob: 1, legs: 0, blink: true, swing: 0 },
];
// contact poses sit 1px lower than passing poses
const WALK: Pose[] = [
  { bob: 1, legs: 1, blink: false, swing: 1 },
  { bob: 0, legs: 2, blink: false, swing: 0 },
  { bob: 1, legs: 3, blink: false, swing: -1 },
  { bob: 0, legs: 4, blink: false, swing: 0 },
];

function frame(sp: Species, p: Pose): Img {
  const img = new Img(32, 32);
  const b = p.bob;
  stamp(img, sp.tail, sp.pal, sp.tailAt[0], sp.tailAt[1] + b);
  stamp(img, sp.legs[p.legs], sp.pal, sp.legsAt[0], sp.legsAt[1]);
  stamp(img, BODY, sp.pal, BODY_AT[0], BODY_AT[1] + b);
  stamp(img, sp.hand, sp.pal, sp.handAt[0] + p.swing, sp.handAt[1] + b);
  stamp(img, ARM, sp.pal, ARM_AT[0] + p.swing, ARM_AT[1] + b);
  stamp(img, sp.head, sp.pal, sp.headAt[0], sp.headAt[1] + b);
  if (p.blink) stamp(img, sp.blink.rows, sp.pal, sp.blink.at[0], sp.blink.at[1] + b);
  outline(img, INK);
  return img;
}

const characterSheet = (sp: Species) =>
  sheet([[...IDLE.map((p) => frame(sp, p)), null, null], WALK.map((p) => frame(sp, p))], 32, 32, 4);

// ───────────────────────────── props: campfire, lock, emotes ─────────────────────────────

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
/** Ordered-dither test: true on roughly `t` (0..1) of pixels. */
const dither = (x: number, y: number, t: number) => (BAYER4[(y & 3) * 4 + (x & 3)] + 0.5) / 16 < t;
/** Dithered gradient between colour stops, t in 0..1. */
function ramp(stops: readonly RGBA[], t: number, x: number, y: number): RGBA {
  const u = Math.min(Math.max(t, 0), 0.9999) * (stops.length - 1);
  const i = Math.floor(u);
  return dither(x, y, u - i) ? stops[i + 1] : stops[i];
}

const FIRE: Palette = {
  R: hex("#c2352a"), // outer flame
  O: hex("#f07c27"),
  Y: hex("#ffc94a"),
  W: hex("#fff2c2"), // hottest core
  d: hex("#5a3220"), // log bark
  D: hex("#3e2216"),
  l: hex("#8a5a36"), // log cut face
  L: hex("#c58c58"),
  s: hex("#8d8f99"), // stones
  S: hex("#62646f"),
  h: hex("#b9bcc6"),
  e: hex("#ff7a2a"), // ember glow on the stones / logs
  o: INK,
};

/** Crossed logs and a ring of stones, drawn at (6, 30) of each 48×48 campfire frame. */
const FIRE_BASE = [
  "...........dddd...........dddd.....",
  "..........dddddd.........dddddd....",
  "........LldddddDDd.....dDDddddlL...",
  "........llDdddddDDdd.dDDdddddDll...",
  ".........lDDddeeeDDDdDDeeeddDDl....",
  "............DDDdeeeedeeeedDDD......",
  "..hss.......lLDDDdeeeeedDDDLl...ssh.",
  ".hsssS......llDD.......DDll....hsssS",
  ".sssSS.hss..........hhs......ssSSs..",
  "..SSS.hsssS..hss..hssssS..ss.hssSS..",
  "......ssSSS.hsssS.sssSSS.hsssSSS....",
  ".......SSS..sssSS..SSSS..sssSS......",
  ".............SSS..........SS........",
];

function flameFrame(f: number): Img {
  const img = new Img(48, 48);
  const rand = rng(91 + f * 17);
  const baseY = 36, cx = 24;
  // three nested tongues; each frame shifts the sway phase by a quarter turn
  const layers: [number, number, RGBA][] = [
    [26, 9, FIRE.R],
    [21, 7, FIRE.O],
    [15, 4.6, FIRE.Y],
    [9, 2.4, FIRE.W],
  ];
  for (const [h, w0, c] of layers) {
    for (let y = baseY; y > baseY - h; y--) {
      const t = (baseY - y) / h;
      const sway = Math.sin(t * 5 + (f * Math.PI) / 2) * 2.2 * t;
      const lick = Math.max(0, Math.sin(t * 9 - f * 1.7)) * 1.2 * (1 - t);
      const w = w0 * Math.pow(1 - t, 0.85) + lick;
      for (let x = Math.ceil(cx + sway - w); x <= Math.floor(cx + sway + w); x++) img.set(x, y, c);
    }
  }
  // two side tongues that flicker in alternate frames
  for (const side of [-1, 1]) {
    const h = 8 + ((f + (side > 0 ? 2 : 0)) % 4) * 2;
    for (let y = baseY - 2; y > baseY - 2 - h; y--) {
      const t = (baseY - 2 - y) / h;
      const x0 = cx + side * (6 + t * 2);
      const w = 2.2 * (1 - t);
      for (let x = Math.ceil(x0 - w); x <= Math.floor(x0 + w); x++) if (!img.alpha(x, y)) img.set(x, y, FIRE.R);
    }
  }
  // sparks
  for (let k = 0; k < 4; k++) {
    const x = Math.round(cx - 8 + rand() * 16), y = Math.round(6 + rand() * 10);
    img.set(x, y, k % 2 ? FIRE.Y : FIRE.O);
  }
  stamp(img, FIRE_BASE, FIRE, 6, 30);
  return img;
}

const LOCK_PAL: Palette = {
  ...HANBOK,
  l: hex("#eef0f4"), // shackle highlight
  L: hex("#c3c7d0"),
  K: hex("#8a8f9c"),
  k: INK, // keyhole
};
/** 12×12 padlock; the body takes the giver's hanbok colour via the key colours. */
const LOCK = [
  "....oooo....",
  "...oLllKo...",
  "..oLoooLKo..",
  "..oLo..oKo..",
  "..oLo..oKo..",
  ".oooooooooo.",
  ".occMMMMMMSo",
  ".ocMMMkkMMSo",
  ".oMMMMkkMMSo",
  ".oMMMMkMMMSo",
  ".oSSSSSSSSSo",
  ".oooooooooo.",
];

const EMO: Palette = {
  y: hex("#ffd34e"), // face
  Y: hex("#e6a92e"),
  a: hex("#ff8a4a"), // angry face
  A: hex("#e0552e"),
  h: hex("#fff2b0"),
  e: INK,
  b: hex("#6cc4ff"), // tears
  B: hex("#3b8fd6"),
  m: hex("#a8303a"), // mouth
  t: hex("#f07a8a"),
  w: hex("#ffffff"), // steam
  W: hex("#cfd6e0"),
  r: hex("#f29a9a"),
  ...{ R: FIRE.R, O: FIRE.O, F: FIRE.Y, H: FIRE.W },
  s: hex("#f6cfa0"), // skin (hands)
  S: hex("#d9a577"),
  c: hex("#fdfaf2"), // sleeve cuffs
  C: hex("#d9d2c4"),
  q: hex("#2f4f8f"),
  Q: hex("#1f3460"),
  g: hex("#ffe27a"), // sparkle
};

const FACE = (f: string, F: string) => [
  "................",
  ".....hhffff.....",
  "...hhffffffff...",
  "..hffffffffffF..",
  "..fffffffffffF..",
  ".fffffffffffffF.",
  ".fffffffffffffF.",
  ".fffffffffffffF.",
  ".fffffffffffffF.",
  ".fffffffffffffF.",
  ".ffffffffffffFF.",
  "..fffffffffffF..",
  "..FfffffffffFF..",
  "...FFffffffFF...",
  ".....FFFFFF.....",
  "................",
].map((r) => r.replaceAll("f", f).replaceAll("F", F));

/** Each emote: [base rows, overlay rows]; overlay is drawn on top of the base. */
const EMOTES: Record<"fire" | "angry" | "pray" | "laugh" | "cry", string[][]> = {
  fire: [[
    "................",
    "......R.........",
    ".....RR.....R...",
    ".....RRR...RR...",
    "....RROR...RR...",
    "....ROORR.RRR...",
    "...RROOORRRORR..",
    "...RROOOORROOR..",
    "..RROOFFOOOOOR..",
    "..RROOFFFOOOOR..",
    "..ROOFFFFFOOOR..",
    "..ROOFFHHFFOOR..",
    "..RROFFHHHFOOR..",
    "...ROOFHHHFORR..",
    "....RROOOORR....",
    "................",
  ]],
  angry: [FACE("a", "A"), [
    "................",
    "................",
    "................",
    "...ee......ee...",
    "....ee....ee....",
    ".....e....e.....",
    "....ee....ee....",
    "....ee....ee....",
    "................",
    "................",
    "......eeee......",
    ".....e....e.....",
    "ww............ww",
    "www..........www",
    ".wW..........Ww.",
    "................",
  ]],
  pray: [[
    "................",
    ".......sS.......",
    "......ssSS......",
    "..g...ssSS...g..",
    ".ggg.sssSSS.ggg.",
    "..g..sssSSS..g..",
    ".....sssSSS.....",
    "....ssssSSSS....",
    "....ssssSSSS....",
    "....ssssSSSS....",
    "....ssssSSSS....",
    "....cccccCCC....",
    "...qccccccCCQ...",
    "..qqqqqqQQQQQQ..",
    "..qqqqqqQQQQQQ..",
    "................",
  ], [
    "................",
    "................",
    "................",
    "................",
    "........e.......",
    "........e.......",
    "........e.......",
    "........e.......",
    "........e.......",
    "........e.......",
    "........e.......",
    "................",
    "................",
    "................",
    "................",
    "................",
  ]],
  laugh: [FACE("y", "Y"), [
    "................",
    "................",
    "................",
    "................",
    "................",
    "....e......e....",
    "...e.e....e.e...",
    "bb............bb",
    "Bb..r......r..bB",
    ".b............b.",
    "....eeeeeeee....",
    "....emmmmmme....",
    ".....emttme.....",
    "......eeee......",
    "................",
    "................",
  ]],
  cry: [FACE("y", "Y"), [
    "................",
    "................",
    "................",
    "...e........e...",
    "....ee....ee....",
    "................",
    "...eee....eee...",
    "....b......b....",
    "....b......b....",
    "....B.eeee.B....",
    "....bemmmmeb....",
    "....Bemttmeb....",
    "....b.eeee.B....",
    "....B......b....",
    "................",
    "................",
  ]],
};
const EMOTE_ORDER = ["fire", "angry", "pray", "laugh", "cry"] as const;

function emote(name: (typeof EMOTE_ORDER)[number]): Img {
  const [base, over] = EMOTES[name];
  const img = new Img(16, 16);
  stamp(img, base, EMO);
  outline(img, INK);
  if (over) stamp(img, over, EMO);
  return img;
}

// ───────────────────────────── backgrounds (640×360) ─────────────────────────────

/** Night forest clearing: starry sky, two pine tree lines, a grassy clearing with a cleared dirt ring in the middle. */
function bgCampfire(): Img {
  const W = 640, H = 360, img = new Img(W, H);
  const rand = rng(7);
  const sky = [hex("#070b1c"), hex("#0c1430"), hex("#142042"), hex("#1d2d54")];
  for (let y = 0; y < 200; y++) for (let x = 0; x < W; x++) img.set(x, y, ramp(sky, y / 200, x, y));
  for (let k = 0; k < 160; k++) {
    const x = Math.floor(rand() * W), y = Math.floor(rand() * 150), big = rand() < 0.12;
    img.set(x, y, rand() < 0.5 ? hex("#cfd8ff") : hex("#8d9cc8"));
    if (big) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) img.set(x + dx, y + dy, hex("#5a6a9a"));
  }
  // crescent moon
  for (let y = -12; y <= 12; y++) for (let x = -12; x <= 12; x++) {
    if (x * x + y * y > 144) continue;
    const cut = (x + 6) ** 2 + (y - 4) ** 2 < 120;
    if (!cut) img.set(548 + x, 48 + y, x * x + y * y > 110 ? hex("#c9c3a0") : hex("#f3ecc4"));
  }
  const pine = (cx: number, base: number, h: number, c: RGBA, rim: RGBA) => {
    for (let y = 0; y < h; y++) {
      const t = y / h, tier = (y % Math.max(4, Math.floor(h / 5))) / Math.max(4, Math.floor(h / 5));
      const w = Math.floor((0.12 + 0.5 * t) * h * 0.42 * (0.6 + 0.4 * tier));
      // tiered silhouette; the lowest row of each tier catches a little light
      for (let x = cx - w; x <= cx + w; x++) img.set(x, base - h + y, tier > 0.8 && x > cx ? rim : c);
    }
  };
  // far tree line (leaves a gap in the middle), then near tree line on both sides
  const farC = hex("#122038"), farE = hex("#1a2c4a");
  for (let y = 172; y < 200; y++) for (let x = 0; x < W; x++) img.set(x, y, farC);
  for (let x = -10; x < W + 10; x += 9 + Math.floor(rand() * 8)) pine(x, 180, 26 + Math.floor(rand() * 26), farC, farE);
  const nearC = hex("#0a1720"), nearE = hex("#12262c");
  for (let x = -20; x < W + 20; x += 18 + Math.floor(rand() * 14)) {
    const d = Math.abs(x - W / 2) / (W / 2);
    if (d < 0.38) continue;
    pine(x, 200 + Math.floor(rand() * 8), Math.floor(60 + d * 90 + rand() * 30), nearC, nearE);
  }
  // ground: grass with a warm dithered glow around the fire spot and a dirt ring
  const grass = [hex("#13261d"), hex("#1a3324"), hex("#22402b"), hex("#2c4c30")];
  const fx = W / 2, fy = 250;
  for (let y = 200; y < H; y++) for (let x = 0; x < W; x++) {
    const depth = (y - 200) / (H - 200);
    const glow = Math.max(0, 1 - Math.hypot((x - fx) / 260, (y - fy) / 110));
    img.set(x, y, ramp(grass, Math.min(1, 0.25 + depth * 0.35 + glow * 0.6), x, y));
    const ring = Math.hypot((x - fx) / 84, (y - fy) / 30);
    if (ring < 1) img.set(x, y, ring > 0.86 ? hex("#3a2c21") : ramp([hex("#4a3727"), hex("#5c4430")], 1 - ring, x, y));
  }
  // grass tufts and a few pebbles / flowers
  const tuftC = [hex("#335a37"), hex("#0f1f17")];
  for (let k = 0; k < 220; k++) {
    const x = Math.floor(rand() * W), y = 206 + Math.floor(rand() * (H - 210));
    if (Math.hypot((x - fx) / 92, (y - fy) / 36) < 1) continue;
    const c = tuftC[k % 2];
    img.set(x, y, c); img.set(x - 1, y - 1, c); img.set(x + 1, y - 1, c); img.set(x, y - 2, c);
  }
  for (let k = 0; k < 30; k++) {
    const x = Math.floor(rand() * W), y = 215 + Math.floor(rand() * (H - 220));
    if (Math.hypot((x - fx) / 92, (y - fy) / 36) < 1) continue;
    if (k % 3) { img.rect(x, y, 3, 2, hex("#4d5262")); img.set(x, y, hex("#6d7384")); }
    else img.set(x, y, k % 2 ? hex("#e8d58a") : hex("#c98aa8"));
  }
  return img;
}

/** Hilltop overlook at dusk: dithered sunset, layered ridges, town lights, and a wooden 난간 railing to hang locks on. */
function bgWall(): Img {
  const W = 640, H = 360, img = new Img(W, H);
  const rand = rng(23);
  const sky = [hex("#2a2550"), hex("#4a3466"), hex("#7a4470"), hex("#c0606a"), hex("#e98f64"), hex("#f5c27a")];
  for (let y = 0; y < 230; y++) for (let x = 0; x < W; x++) img.set(x, y, ramp(sky, y / 215, x, y));
  // setting sun
  for (let y = -26; y <= 26; y++) for (let x = -26; x <= 26; x++)
    if (x * x + y * y <= 676 && 196 + y < 205) img.set(470 + x, 196 + y, (196 + y) % 6 < 2 && y > 6 ? hex("#f8d08a") : hex("#ffe6a6"));
  for (let k = 0; k < 40; k++) img.set(Math.floor(rand() * W), Math.floor(rand() * 70), hex("#9a8ac0"));
  // ridges, far to near
  const ridges: [number, number, RGBA][] = [[178, 16, hex("#8a5a78")], [196, 20, hex("#5e3f63")], [214, 16, hex("#3e2b4c")]];
  ridges.forEach(([base, amp, c], i) => {
    for (let x = 0; x < W; x++) {
      const top = Math.round(base - amp * (0.6 * Math.sin(x / (53 + i * 17) + i * 2) + 0.4 * Math.sin(x / (19 + i * 5) + i)));
      for (let y = top; y < H; y++) img.set(x, y, c);
    }
  });
  // town lights in the valley
  for (let k = 0; k < 70; k++) {
    const x = Math.floor(rand() * W), y = 222 + Math.floor(rand() * 18);
    img.set(x, y, rand() < 0.7 ? hex("#ffd27a") : hex("#ff9e6a"));
  }
  // overlook deck: stone slabs
  const deck = [hex("#3a2d36"), hex("#47363c"), hex("#56423f")];
  const D0 = 284;
  for (let y = D0; y < H; y++) for (let x = 0; x < W; x++) {
    const t = (y - D0) / (H - D0);
    let c = ramp(deck, 0.3 + t * 0.7, x, y);
    const row = Math.floor((y - D0) / 20), off = row % 2 ? 40 : 0;
    if ((y - D0) % 20 === 0 || (x + off) % 80 === 0) c = hex("#2a2028");
    img.set(x, y, c);
  }
  // 난간: two horizontal rails with posts every 80px and thin balusters between
  const wood = { hi: hex("#c0784a"), mid: hex("#8f4f2e"), lo: hex("#5e3020"), ink: INK };
  const beam = (y: number, h: number) => {
    img.rect(0, y - 1, W, 1, wood.ink);
    img.rect(0, y, W, 1, wood.hi);
    img.rect(0, y + 1, W, h - 2, wood.mid);
    img.rect(0, y + h - 1, W, 1, wood.lo);
    img.rect(0, y + h, W, 1, wood.ink);
  };
  for (let x = 20; x < W; x += 20) if (x % 80 !== 40) { img.rect(x, 240, 3, 34, wood.ink); img.rect(x + 1, 240, 1, 34, wood.mid); }
  beam(232, 7); // top rail (locks hang from here)
  beam(270, 6); // bottom rail
  for (let x = 40; x < W; x += 80) {
    img.rect(x - 6, 218, 13, 74, wood.ink);
    img.rect(x - 5, 219, 11, 72, wood.mid);
    img.rect(x - 5, 219, 2, 72, wood.hi);
    img.rect(x + 3, 219, 3, 72, wood.lo);
    // rounded cap (보주)
    for (let y = -6; y <= 0; y++) for (let dx = -5; dx <= 5; dx++)
      if (dx * dx + (y + 1) * (y + 1) * 2 <= 30) img.set(x + dx, 214 + y, dx * dx + (y + 1) * (y + 1) * 2 > 20 ? wood.ink : dx < -1 ? wood.hi : wood.mid);
  }
  return img;
}

// ───────────────────────────── output ─────────────────────────────

const OUT = new URL("../client/public/sprites/", import.meta.url).pathname;

function asImageData(img: Img): ImageData {
  return { data: img.data, width: img.width, height: img.height, colorSpace: "srgb" } as ImageData;
}
function recolored(img: Img, color: HanbokColor): Img {
  const out = new Img(img.width, img.height);
  out.data.set(recolor(asImageData(img), color).data);
  return out;
}

function main() {
  const previewArg = process.argv.indexOf("--preview");
  const previewDir = previewArg > 0 ? process.argv[previewArg + 1] : null;
  mkdirSync(OUT, { recursive: true });

  const assets: Record<string, Img> = {
    "bird.png": characterSheet(BIRD),
    "mouse.png": characterSheet(MOUSE),
    "campfire.png": sheet([[0, 1, 2, 3].map(flameFrame)], 48, 48, 4),
    "lock.png": (() => { const l = new Img(12, 12); stamp(l, LOCK, LOCK_PAL); return l; })(),
    "emotes.png": sheet([EMOTE_ORDER.map(emote)], 16, 16, 5),
    "bg-campfire.png": bgCampfire(),
    "bg-wall.png": bgWall(),
  };
  for (const [name, img] of Object.entries(assets)) writePng(img, join(OUT, name));

  const total = readdirSync(OUT).reduce((s, f) => s + statSync(join(OUT, f)).size, 0);
  console.log(`wrote ${Object.keys(assets).length} sprites to ${OUT} (${(total / 1024).toFixed(1)} KB total)`);

  if (previewDir) writePreviews(assets, previewDir);
}

/** Upscaled previews for eyeballing (not committed): every sheet, each hanbok recolour, and a mock scene. */
function writePreviews(assets: Record<string, Img>, dir: string) {
  mkdirSync(dir, { recursive: true });
  const bg = hex("#3b4a5a");
  const colors = Object.keys(HANBOK_HEX) as HanbokColor[];
  for (const [name, img] of Object.entries(assets)) writePng(upscale(img, img.width > 200 ? 2 : 6, bg), join(dir, name));
  for (const sp of ["bird", "mouse"] as const) {
    const img = assets[`${sp}.png`];
    const all = new Img(img.width, img.height * colors.length);
    colors.forEach((c, i) => {
      const r = recolored(img, c);
      all.blit(r, 0, i * img.height);
      writePng(upscale(r, 6, bg), join(dir, `${sp}-${c}.png`));
    });
    writePng(upscale(all, 6, bg), join(dir, `${sp}-all-colors.png`));
    const idle = new Img(32 * colors.length, 32); // idle frame 0 in every colour, large
    colors.forEach((c, i) => idle.blit(crop(recolored(img, c), 0, 0, 32, 32), i * 32, 0));
    writePng(upscale(idle, 12, bg), join(dir, `${sp}-idle-zoom.png`));
  }
  const locks = new Img(12 * colors.length + colors.length, 12);
  colors.forEach((c, i) => locks.blit(recolored(assets["lock.png"], c), i * 13, 0));
  writePng(upscale(locks, 8, bg), join(dir, "lock-all-colors.png"));
  // mock campfire scene: background + fire + a ring of avatars (some flipped to face left)
  const scene = new Img(640, 360);
  scene.blit(assets["bg-campfire.png"], 0, 0);
  scene.blit(crop(assets["campfire.png"], 0, 0, 48, 48), 296, 214);
  colors.forEach((c, i) => {
    const sp = i % 2 ? "mouse" : "bird";
    let f = crop(recolored(assets[`${sp}.png`], c), (i % 2) * 32, 0, 32, 32);
    if (i >= 3) f = flipX(f);
    scene.blit(f, [200, 250, 245, 360, 400][i], [230, 280, 200, 285, 225][i]);
  });
  writePng(upscale(crop(scene, 160, 150, 320, 180), 3), join(dir, "scene-campfire.png"));
  const wall = new Img(640, 360);
  wall.blit(assets["bg-wall.png"], 0, 0);
  colors.forEach((c, i) => wall.blit(recolored(assets["lock.png"], c), 60 + i * 23 + (i > 2 ? 40 : 0), 239));
  writePng(upscale(crop(wall, 0, 160, 320, 180), 3), join(dir, "scene-wall.png"));
  console.log(`previews in ${dir}`);
}

main();
