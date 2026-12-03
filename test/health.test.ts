import { SELF } from "cloudflare:test";
import { it, expect } from "vitest";

it("GET /api/health -> 200 {ok:true}", async () => {
  const res = await SELF.fetch("https://example.com/api/health");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
});
