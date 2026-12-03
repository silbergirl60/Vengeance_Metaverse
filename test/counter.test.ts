import { SELF, env } from "cloudflare:test";
import { it, expect, vi } from "vitest";
import { sumShards } from "../src/worker/counter/routes";
import { formatVisitors } from "../src/shared/copy";

const mk = (ip: string) =>
  SELF.fetch("https://example.com/api/users", {
    method: "POST",
    headers: { "content-type": "application/json", "CF-Connecting-IP": ip },
    body: JSON.stringify({ nickname: "토끼", species: "bird", color: "dahong" }),
  });

// waitUntil work finishes after the response, so poll the shard DOs directly (bypasses the cache).
const settle = (n: number) => vi.waitFor(async () => expect(await sumShards(env)).toBe(n));

it("3 user creations → total 3", async () => {
  const before = await sumShards(env);
  for (const ip of ["7.0.0.1", "7.0.0.2", "7.0.0.3"]) expect((await mk(ip)).status).toBe(201);
  await settle(before + 3);
});

it("formatVisitors(128402) === \"지금까지 128,402명이 원한을 적으러 왔다\"", () => {
  expect(formatVisitors(128402)).toBe("지금까지 128,402명이 원한을 적으러 왔다");
});

it("recover does not increment", async () => {
  const before = await sumShards(env);
  const created = (await (await mk("7.0.1.1")).json()) as any;
  await settle(before + 1);
  const total = await sumShards(env);
  const r = await SELF.fetch("https://example.com/api/recover", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: created.recoveryCode }),
  });
  expect(r.status).toBe(200);
  await new Promise((res) => setTimeout(res, 100));
  expect(await sumShards(env)).toBe(total);
});

it("GET /api/visitors returns {total} with cache header", async () => {
  const res = await SELF.fetch("https://example.com/api/visitors");
  expect(res.status).toBe(200);
  expect(res.headers.get("Cache-Control")).toBe("public, max-age=5");
  expect(typeof ((await res.json()) as any).total).toBe("number");
});
