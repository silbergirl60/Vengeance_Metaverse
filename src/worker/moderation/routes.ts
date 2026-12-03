import { Hono } from "hono";
import { DAILY_REPORT_LIMIT, REPORT_HIDE_THRESHOLD } from "../../shared/limits";
import { kstDayStart } from "../time";
import { HttpError } from "../grudges/repo";
import { requireUser, type AppEnv } from "../identity/middleware";

export const moderation = new Hono<AppEnv>();

moderation.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.reason, reason: err.reason }, err.status);
  throw err;
});

moderation.post("/api/blocks", requireUser, async (c) => {
  const user = c.get("user");
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.grudgeId !== "string") throw new HttpError(400, "invalid");
  const g = await c.env.DB.prepare("SELECT author_id, recipient_id FROM grudges WHERE id = ?")
    .bind(body.grudgeId)
    .first<{ author_id: string; recipient_id: string | null }>();
  if (!g) throw new HttpError(404, "not_found");
  if (g.author_id === user.id) throw new HttpError(403, "forbidden");
  if (g.recipient_id !== null && g.recipient_id !== user.id) throw new HttpError(403, "forbidden");
  await c.env.DB.prepare("INSERT OR IGNORE INTO blocks(blocker_id, blocked_id) VALUES(?,?)").bind(user.id, g.author_id).run();
  return c.body(null, 204);
});

moderation.post("/api/reports", requireUser, async (c) => {
  const user = c.get("user");
  const body = await c.req.json().catch(() => null);
  if (!body || (body.type !== "grudge" && body.type !== "thanks") || typeof body.id !== "string") {
    throw new HttpError(400, "invalid");
  }
  const table = body.type === "grudge" ? "grudges" : "thanks";
  const t = await c.env.DB.prepare(`SELECT * FROM ${table} WHERE id = ?`)
    .bind(body.id)
    .first<{ author_id: string; state: string; recipient_id: string | null }>();
  if (!t) throw new HttpError(404, "not_found");
  if (t.author_id === user.id) throw new HttpError(403, "forbidden");
  // Thanks wall: anyone but the author may report while it is still open (sent); once locked onto
  // the wall only the bound recipient may — otherwise strangers could vandalize the wall by reporting.
  if (body.type === "thanks" && !(t.state === "sent" || (t.state === "locked" && t.recipient_id === user.id))) {
    throw new HttpError(403, "forbidden");
  }
  const today = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND created_at >= ?")
    .bind(user.id, kstDayStart())
    .first<{ n: number }>();
  if ((today?.n ?? 0) >= DAILY_REPORT_LIMIT) return c.json({ error: "rate_limited", reason: "report_limit" }, 429);
  await c.env.DB.prepare("INSERT OR IGNORE INTO reports(target_type, target_id, reporter_id, created_at) VALUES(?,?,?,?)")
    .bind(body.type, body.id, user.id, Date.now())
    .run();
  // Count after insert and hide in one statement so concurrent reporters cannot miss the threshold.
  await c.env.DB.prepare(
    `UPDATE ${table} SET hidden = 1 WHERE id = ?1 AND (SELECT COUNT(*) FROM reports WHERE target_type = ?2 AND target_id = ?1) >= ?3`,
  )
    .bind(body.id, body.type, REPORT_HIDE_THRESHOLD)
    .run();
  return c.body(null, 204);
});
