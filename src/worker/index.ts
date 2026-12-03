import { Hono } from "hono";
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";

const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", (c) => c.json({ ok: true }));

export class CampfireRoom extends DurableObject<Env> {}
export class Lobby extends DurableObject<Env> {}
export class VisitorCounter extends DurableObject<Env> {}

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, _env: Env, _ctx: ExecutionContext): Promise<void> {
    // purge job is added in a later task
  },
} satisfies ExportedHandler<Env>;
