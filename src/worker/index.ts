import { Hono } from "hono";
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { identity } from "./identity/routes";
import { grudges } from "./grudges/routes";
import { thanks } from "./thanks/routes";
import { moderation } from "./moderation/routes";
import { admin } from "./admin/routes";
import { counter } from "./counter/routes";
import { campfire } from "./campfire/routes";
import { grudgePage } from "./pages/grudge-page";
import { thanksPage } from "./pages/thanks-page";

const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", (c) => c.json({ ok: true }));
app.route("/", identity);
app.route("/", grudges);
app.route("/", thanks);
app.route("/", moderation);
app.route("/", admin);
app.route("/", counter);
app.route("/", campfire);
app.route("/", grudgePage);
app.route("/", thanksPage);

export class CampfireRoom extends DurableObject<Env> {}
export { Lobby } from "./campfire/lobby";
export { VisitorCounter } from "./counter/visitor-counter";

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, _env: Env, _ctx: ExecutionContext): Promise<void> {
    // purge job is added in a later task
  },
} satisfies ExportedHandler<Env>;
