import { env } from "cloudflare:test";
import { it, expect, beforeEach } from "vitest";
import { purgeBurned } from "../src/worker/cron/purge";
import { kstDay } from "../src/worker/time";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 3, 3, 0, 0);

beforeEach(async () => {
  await env.DB.batch(["grudges", "reports", "ip_daily"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
});

async function g(id: string, burnedAt: number | null) {
  await env.DB.prepare(
    "INSERT INTO grudges(id,author_id,recipient_nick,content,condition,state,hidden,created_at,updated_at,burned_at) VALUES(?,?,?,?,?,?,0,1,1,?)",
  ).bind(id, "a", "b", "c", "d", burnedAt === null ? "resolved" : "burned", burnedAt).run();
}
const rep = (id: string) =>
  env.DB.prepare("INSERT INTO reports(target_type,target_id,reporter_id,created_at) VALUES('grudge',?,?,1)").bind(id, "r1").run();
const ids = async () =>
  (await env.DB.prepare("SELECT id FROM grudges ORDER BY id").all<{ id: string }>()).results.map((r) => r.id);

it("deletes grudges burned over 30 days ago, keeps newer, returns count", async () => {
  await g("old", NOW - 31 * DAY);
  await g("new", NOW - 29 * DAY);
  await g("unburned", null);
  expect(await purgeBurned(env.DB, NOW)).toBe(1);
  expect(await ids()).toEqual(["new", "unburned"]);
});

it("removes reports of purged grudges only", async () => {
  await g("old", NOW - 31 * DAY);
  await g("new", NOW - 1 * DAY);
  await rep("old");
  await rep("new");
  await env.DB.prepare("INSERT INTO reports(target_type,target_id,reporter_id,created_at) VALUES('thanks','old','r1',1)").run();
  await purgeBurned(env.DB, NOW);
  const r = await env.DB.prepare("SELECT target_type,target_id FROM reports ORDER BY target_type").all();
  expect(r.results).toEqual([
    { target_type: "grudge", target_id: "new" },
    { target_type: "thanks", target_id: "old" },
  ]);
});

it("deletes ip_daily rows older than 2 KST days", async () => {
  const d = (n: number) => kstDay(NOW - n * DAY);
  for (const n of [0, 1, 2, 3, 10])
    await env.DB.prepare("INSERT INTO ip_daily(ip,day,count) VALUES('1.1.1.1',?,1)").bind(d(n)).run();
  await purgeBurned(env.DB, NOW);
  const r = await env.DB.prepare("SELECT day FROM ip_daily ORDER BY day").all<{ day: string }>();
  expect(r.results.map((x) => x.day)).toEqual([d(2), d(1), d(0)]);
});
