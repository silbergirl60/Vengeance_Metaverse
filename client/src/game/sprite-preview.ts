import type { HanbokColor, Species } from "@shared/types";
import { recolor } from "./palette";

/** Character sheets are 4×2 frames of 32px; frame 0 (row 0, col 0) is idle. */
export const FRAME = 32;

const sheets = new Map<Species, Promise<HTMLImageElement>>();
function loadSheet(species: Species): Promise<HTMLImageElement> {
  let p = sheets.get(species);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => { sheets.delete(species); reject(new Error(`sprite ${species} failed to load`)); };
      img.src = `${import.meta.env.BASE_URL}sprites/${species}.png`;
    });
    sheets.set(species, p);
  }
  return p;
}

/**
 * Draws idle frame 0 of `species` recoloured to `color` into a 32×32 canvas (scale it up with CSS
 * `image-rendering: pixelated`). Resolves false if canvas is unavailable or the sheet fails to load;
 * a newer call on the same canvas wins over an older one still loading.
 */
const latest = new WeakMap<HTMLCanvasElement, number>();
let seq = 0;
export async function drawSpeciesPreview(canvas: HTMLCanvasElement, species: Species, color: HanbokColor): Promise<boolean> {
  const id = ++seq;
  latest.set(canvas, id);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  let sheet: HTMLImageElement;
  try { sheet = await loadSheet(species); } catch { return false; }
  if (latest.get(canvas) !== id) return false;
  canvas.width = canvas.height = FRAME;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, FRAME, FRAME);
  ctx.drawImage(sheet, 0, 0, FRAME, FRAME, 0, 0, FRAME, FRAME);
  ctx.putImageData(recolor(ctx.getImageData(0, 0, FRAME, FRAME), color), 0, 0);
  return true;
}
