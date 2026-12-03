import { DurableObject } from "cloudflare:workers";
import { ROOM_CAPACITY } from "../../shared/limits";
import type { Env } from "../env";

/** Tracks public room occupancy (`p-{n}` → count). Rooms enforce capacity themselves. */
export class Lobby extends DurableObject<Env> {
  async assign(): Promise<string> {
    const counts = await this.ctx.storage.list<number>({ prefix: "p-" });
    for (let n = 0; ; n++) {
      if ((counts.get(`p-${n}`) ?? 0) < ROOM_CAPACITY) return `p-${n}`;
    }
  }
  async report(room: string, count: number): Promise<void> {
    if (!room.startsWith("p-")) return;
    await this.ctx.storage.put(room, count);
  }
}
