import { Hono } from "hono";
import type { Env } from "./env";
import { identity } from "./identity/routes";
import { grudges } from "./grudges/routes";
import { thanks } from "./thanks/routes";
import { moderation } from "./moderation/routes";
import { admin } from "./admin/routes";
import { counter } from "./counter/routes";
import { campfire } from "./campfire/routes";
import { grudgePage } from "./pages/grudge-page";
import { purgeBurned } from "./cron/purge";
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

export { CampfireRoom } from "./campfire/room";
export { Lobby } from "./campfire/lobby";
export { VisitorCounter } from "./counter/visitor-counter";

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(purgeBurned(env.DB, Date.now()));
  },
} satisfies ExportedHandler<Env>;
