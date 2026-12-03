export const LOCK_SIZE = 12;
export const WALL_H = 360;
export const WALL_VIEW_W = 640;
const CELL = 14; // LOCK_SIZE + 2: with ±3px jitter two locks overlap at most (12-8)²/12² ≈ 11%
const JITTER = 3;
const MARGIN = 16;
const ROW_Y = [246, 260]; // centers between the top rail (y≈232–239) and the bottom rail (y≈272)
const ROWS = ROW_Y.length;

/** FNV-1a, salted so x and y jitter are independent. */
function hash(s: string, salt: number): number {
  let x = (0x811c9dc5 ^ salt) >>> 0;
  for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return x;
}
const jitter = (id: string, salt: number) => (hash(id, salt) % (2 * JITTER + 1)) - JITTER;

/** Wall width that fits `n` locks (never narrower than one screen). */
export function wallWidthFor(n: number): number {
  return Math.max(WALL_VIEW_W, MARGIN * 2 + Math.ceil(n / ROWS) * CELL);
}

/**
 * Lock centers along the railing. Slot = list position (so appending older locks never moves existing ones),
 * jitter = id hash. If `wallW` is too narrow, extra locks stack in further rows rather than overlapping.
 */
export function layoutLocks(ids: string[], wallW: number): { x: number; y: number }[] {
  const cols = Math.max(1, Math.floor((wallW - MARGIN * 2) / CELL));
  return ids.map((id, i) => {
    const col = Math.floor(i / ROWS) % cols;
    const band = Math.floor(i / (ROWS * cols));
    const row = i % ROWS;
    return {
      x: MARGIN + col * CELL + CELL / 2 + jitter(id, 1),
      y: ROW_Y[row]! + band * CELL * ROWS + jitter(id, 2),
    };
  });
}
