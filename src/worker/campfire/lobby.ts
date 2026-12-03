import { DurableObject } from "cloudflare:workers";
import { ROOM_CAPACITY } from "../../shared/limits";
import type { Env } from "../env";

/** A count older than this is treated as 0 (the room died without reporting its last value). */
export const LOBBY_STALE_MS = 2 * 60_000;

interface Entry {
  count: number;
  at: number;
}

/** Tracks public room occupancy (`p-{n}` → {count, at}). Rooms enforce capacity themselves. */
export class Lobby extends DurableObject<Env> {
  /** Injectable clock (tests). */
  now: () => number = () => Date.now();

  async assign(): Promise<string> {
    const counts = await this.ctx.storage.list<Entry | number>({ prefix: "p-" });
    const now = this.now();
    const live = (e: Entry | number | undefined): number =>
      e === undefined || typeof e === "number" || now - e.at > LOBBY_STALE_MS ? 0 : e.count;
    for (let n = 0; ; n++) {
      if (live(counts.get(`p-${n}`)) < ROOM_CAPACITY) return `p-${n}`;
    }
  }
  async report(room: string, count: number): Promise<void> {
    if (!room.startsWith("p-")) return;
    await this.ctx.storage.put(room, { count, at: this.now() } satisfies Entry);
  }
}
