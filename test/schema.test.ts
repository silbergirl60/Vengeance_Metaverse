import { env } from "cloudflare:workers";
import { it, expect } from "vitest";

it("applies migrations: all tables exist", async () => {
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type='table'",
  ).all<{ name: string }>();
  const names = results.map((r) => r.name);
  for (const t of ["users", "device_keys", "grudges", "thanks", "blocks", "reports", "ip_daily"]) {
    expect(names).toContain(t);
  }
});
