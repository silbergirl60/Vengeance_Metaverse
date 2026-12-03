export interface Sample {
  t: number;
  x: number;
  y: number;
}

/** Remote avatars are drawn this far in the past so there is (usually) a sample on each side. */
export const INTERP_DELAY_MS = 150;
/** Gap after which a new sample re-anchors the old position just before it (peer was standing still). */
const IDLE_GAP_MS = 200;
const REANCHOR_MS = 100;

/**
 * Position at `renderT` (= now − INTERP_DELAY_MS): linear between the two samples around it;
 * before the first sample the first value, past the last sample the last value. `samples` is
 * sorted by `t` and non-empty.
 */
export function interpolate(samples: readonly Sample[], renderT: number): { x: number; y: number } {
  const last = samples[samples.length - 1]!;
  if (renderT >= last.t) return { x: last.x, y: last.y };
  const first = samples[0]!;
  if (renderT <= first.t) return { x: first.x, y: first.y };
  for (let i = samples.length - 1; i > 0; i--) {
    const a = samples[i - 1]!;
    if (a.t <= renderT) {
      const b = samples[i]!;
      const k = b.t === a.t ? 1 : (renderT - a.t) / (b.t - a.t);
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
    }
  }
  return { x: first.x, y: first.y };
}

/**
 * Appends `s`, keeping at most `max` samples. The server only sends positions that changed, so
 * after an idle gap a copy of the previous position is inserted just before `s`; otherwise the
 * avatar would creep across the whole gap instead of walking at its real speed.
 */
export function pushSample(buf: Sample[], s: Sample, max = 8): void {
  const prev = buf[buf.length - 1];
  if (prev && s.t - prev.t > IDLE_GAP_MS) buf.push({ t: s.t - REANCHOR_MS, x: prev.x, y: prev.y });
  buf.push(s);
  if (buf.length > max) buf.splice(0, buf.length - max);
}
