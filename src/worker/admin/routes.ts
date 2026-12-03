import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import type { Env } from "../env";
import { PAGE } from "./page";

export const admin = new Hono<{ Bindings: Env }>();

async function sha(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}

/** Constant-time compare over SHA-256 digests (equal length, no early exit). */
async function tokenOk(given: string, expected: string): Promise<boolean> {
  if (!expected) return false;
  const [a, b] = await Promise.all([sha(given), sha(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

const requireAdmin: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const m = /^Bearer (.+)$/.exec(c.req.header("Authorization") ?? "");
  if (!m || !(await tokenOk(m[1], c.env.ADMIN_TOKEN))) return c.json({ error: "unauthorized" }, 401);
  await next();
};

const TABLES = { grudge: "grudges", thanks: "thanks" } as const;
const tableOf = (t: string) => (t === "grudge" || t === "thanks" ? TABLES[t] : null);

admin.get("/admin/reports", async (c, next) => {
  const wantsJson = c.req.query("format") === "json" || (c.req.header("Accept") ?? "").includes("application/json");
  if (!wantsJson) {
    c.header("Cache-Control", "no-store");
    return c.html(PAGE);
  }
  return requireAdmin(c, next);
});

admin.get("/admin/reports", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT r.target_type AS type, r.target_id AS id, COUNT(*) AS reports,
            COALESCE(g.hidden, t.hidden) AS hidden, COALESCE(g.content, t.content) AS content
     FROM reports r
     LEFT JOIN grudges g ON r.target_type = 'grudge' AND g.id = r.target_id
     LEFT JOIN thanks t ON r.target_type = 'thanks' AND t.id = r.target_id
     GROUP BY r.target_type, r.target_id
     ORDER BY reports DESC, MAX(r.created_at) DESC
     LIMIT 200`,
  ).all();
  c.header("Cache-Control", "no-store");
  return c.json({ items: results });
});

for (const [action, value] of [["hide", 1], ["unhide", 0]] as const) {
  admin.post(`/admin/:type/:id/${action}`, requireAdmin, async (c) => {
    const table = tableOf(c.req.param("type"));
    if (!table) return c.json({ error: "invalid", reason: "type" }, 400);
    const r = await c.env.DB.prepare(`UPDATE ${table} SET hidden = ? WHERE id = ?`).bind(value, c.req.param("id")).run();
    if (r.meta.changes === 0) return c.json({ error: "not_found", reason: "not_found" }, 404);
    return c.body(null, 204);
  });
}

admin.delete("/admin/:type/:id", requireAdmin, async (c) => {
  const type = c.req.param("type");
  const table = tableOf(type);
  if (!table) return c.json({ error: "invalid", reason: "type" }, 400);
  const id = c.req.param("id");
  const [r] = await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id),
    c.env.DB.prepare("DELETE FROM reports WHERE target_type = ? AND target_id = ?").bind(type, id),
  ]);
  if (r.meta.changes === 0) return c.json({ error: "not_found", reason: "not_found" }, 404);
  return c.body(null, 204);
});
