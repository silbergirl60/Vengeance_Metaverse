import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env";

export class VisitorCounter extends DurableObject<Env> {
  async increment(): Promise<void> {
    this.ctx.storage.put("count", ((await this.ctx.storage.get<number>("count")) ?? 0) + 1);
  }
  async get(): Promise<number> {
    return (await this.ctx.storage.get<number>("count")) ?? 0;
  }
}
