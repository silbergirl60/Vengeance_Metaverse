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
/** How long a load abandoned by the timeout may keep running in the background (waitUntil). */
const BACKGROUND_LOAD_MS = 10_000;
/**
 * `load` is indirected so tests can stub a slow/failing counter; `last`/`lastAt` are the last total
 * this isolate saw and when (module scope = isolate memory). A total younger than COUNTER_CACHE_S is
 * served without loading — on *.workers.dev the Cache API is a no-op, so this is the only cache there.
 */
export const counterHooks: { load: typeof getVisitorTotal; last: number | null; lastAt: number } = {
  load: getVisitorTotal,
  last: null,
  lastAt: 0,
};

/**
 * Visitor total that never blocks a page: gives up after VISITOR_TIMEOUT_MS (or on error) and falls
 * back to the last value seen by this isolate, or null when there is none (callers render neutral text).
 * A load that misses the timeout keeps running via waitUntil and fills `last` for the next request.
 */
export async function visitorTotalSafe(env: Env, ctx: Pick<ExecutionContext, "waitUntil">): Promise<number | null> {
  if (counterHooks.last !== null && Date.now() - counterHooks.lastAt < COUNTER_CACHE_S * 1000) return counterHooks.last;
  const load = counterHooks.load(env, ctx).then((total) => {
    counterHooks.last = total;
    counterHooks.lastAt = Date.now();
    return total;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      load,
      new Promise<never>((_, rej) => (timer = setTimeout(() => rej(new Error("visitor counter timeout")), VISITOR_TIMEOUT_MS))),
    ]);
  } catch {
    ctx.waitUntil(Promise.race([load.catch(() => {}), new Promise((r) => setTimeout(r, BACKGROUND_LOAD_MS))]));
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
