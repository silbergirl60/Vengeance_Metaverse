const KST_MS = 9 * 3600_000;
const DAY_MS = 86_400_000;

export function kstDay(now = Date.now()): string {
  return new Date(now + KST_MS).toISOString().slice(0, 10);
}

/** UTC epoch ms of today's 00:00 in KST. */
export function kstDayStart(now = Date.now()): number {
  return Math.floor((now + KST_MS) / DAY_MS) * DAY_MS - KST_MS;
}
