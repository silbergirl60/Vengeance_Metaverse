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

export const counter = new Hono<{ Bindings: Env }>();

counter.get("/api/visitors", async (c) => {
  const total = await getVisitorTotal(c.env, c.executionCtx);
  c.header("Cache-Control", `public, max-age=${COUNTER_CACHE_S}`);
  return c.json({ total });
});
