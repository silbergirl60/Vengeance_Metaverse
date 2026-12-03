import { Hono } from "hono";
import { COUNTER_CACHE_S, COUNTER_SHARDS } from "../../shared/limits";
import type { Env } from "../env";
import type { VisitorCounter } from "./visitor-counter";

const CACHE_KEY = "https://cache/visitors";
const shard = (env: Env, n: number) =>
  env.COUNTER.get(env.COUNTER.idFromName("shard-" + n)) as unknown as DurableObjectStub<VisitorCounter>;

export async function bumpVisitors(env: Env): Promise<void> {
  await shard(env, Math.floor(Math.random() * COUNTER_SHARDS)).increment();
}

/** Uncached sum of all shards. */
export async function sumShards(env: Env): Promise<number> {
  const parts = await Promise.all(Array.from({ length: COUNTER_SHARDS }, (_, n) => shard(env, n).get()));
  return parts.reduce((a, b) => a + b, 0);
}

export async function getVisitorTotal(env: Env, ctx: Pick<ExecutionContext, "waitUntil">): Promise<number> {
  const cache = caches.default;
  const hit = await cache.match(CACHE_KEY);
  if (hit) return Number(await hit.text());
  const total = await sumShards(env);
  ctx.waitUntil(
    cache.put(CACHE_KEY, new Response(String(total), { headers: { "Cache-Control": `max-age=${COUNTER_CACHE_S}` } })),
  );
  return total;
}

export const VISITOR_TIMEOUT_MS = 150;
/**
 * `load` is indirected so tests can stub a slow/failing counter; `last` is the last total this
 * isolate saw (module scope = isolate memory), the fallback when the counter is slow or down.
 */
export const counterHooks: { load: typeof getVisitorTotal; last: number | null } = { load: getVisitorTotal, last: null };

/**
 * Visitor total that never blocks a page: gives up after VISITOR_TIMEOUT_MS (or on error) and falls
 * back to the last value seen by this isolate, or null when there is none (callers render neutral text).
 */
export async function visitorTotalSafe(env: Env, ctx: Pick<ExecutionContext, "waitUntil">): Promise<number | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const total = await Promise.race([
      counterHooks.load(env, ctx),
      new Promise<never>((_, rej) => (timer = setTimeout(() => rej(new Error("visitor counter timeout")), VISITOR_TIMEOUT_MS))),
    ]);
    counterHooks.last = total;
    return total;
  } catch {
    return counterHooks.last;
  } finally {
    clearTimeout(timer);
  }
}

export const counter = new Hono<{ Bindings: Env }>();

counter.get("/api/visitors", async (c) => {
  const total = await visitorTotalSafe(c.env, c.executionCtx);
  if (total === null) {
    c.header("Cache-Control", "no-store");
    return c.json({ error: "unavailable", reason: "unavailable" }, 503);
  }
  c.header("Cache-Control", `public, max-age=${COUNTER_CACHE_S}`);
  return c.json({ total });
});
