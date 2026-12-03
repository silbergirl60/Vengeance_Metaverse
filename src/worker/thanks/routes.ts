import { Hono } from "hono";
import { DAILY_WRITE_LIMIT, MAX_NICK_LEN, MAX_THANKS_LEN } from "../../shared/limits";
import type { HanbokColor, ThanksView } from "../../shared/types";
import { HttpError } from "../grudges/repo";
import { newId } from "../identity/keys";
import { optionalUser, requireUser, type AppEnv } from "../identity/middleware";
import { dailyWriteCount, isBlocked } from "../moderation/limits";
import { containsBanned, validateText } from "../moderation/text";
import { getThanks, getThanksRow, lockThanks, wallPage } from "./repo";
import { toThanksView } from "./view";

export const thanks = new Hono<AppEnv>();

thanks.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.reason, reason: err.reason }, err.status);
  throw err;
});

export type WallLock = { id: string; color: HanbokColor; text: string | null; authorNick: string | null; lockedAt: number };

thanks.post("/api/thanks", requireUser, async (c) => {
  const user = c.get("user");
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.recipientNick !== "string" || typeof body.content !== "string") {
    return c.json({ error: "invalid", reason: "invalid" }, 400);
  }
  const nick = validateText(body.recipientNick, MAX_NICK_LEN);
  const content = validateText(body.content, MAX_THANKS_LEN);
  for (const r of [nick, content]) {
    if (!r.ok) return c.json({ error: "invalid", reason: r.reason }, 400);
  }
  if (!nick.ok || !content.ok) return c.json({ error: "invalid", reason: "invalid" }, 400);
  if ((await dailyWriteCount(c.env.DB, user.id)) >= DAILY_WRITE_LIMIT) {
    return c.json({ error: "rate_limited", reason: "daily_limit" }, 429);
  }
  const id = newId(16);
  await c.env.DB.prepare(
    "INSERT INTO thanks(id, author_id, recipient_nick, recipient_id, content, is_public, state, hidden, created_at, locked_at) VALUES(?,?,?,NULL,?,?,'sent',0,?,NULL)",
  )
    .bind(id, user.id, nick.value, content.value, body.isPublic === true ? 1 : 0, Date.now())
    .run();
  const row = (await getThanksRow(c.env.DB, id))!;
  return c.json({ thanks: toThanksView(row), link: `/t/${id}` }, 201);
});

thanks.get("/api/thanks/:id", optionalUser, async (c) => {
  const user = c.get("user") ?? null;
  const row = await getThanksRow(c.env.DB, c.req.param("id"));
  if (!row || row.hidden === 1) throw new HttpError(404, "not_found");
  if (user && (await isBlocked(c.env.DB, user.id, row.author_id))) throw new HttpError(404, "not_found");
  const role = !user
    ? "anon"
    : user.id === row.author_id
      ? "author"
      : row.recipient_id === null || row.recipient_id === user.id
        ? "recipient"
        : "stranger";
  return c.json({ thanks: toThanksView(row) satisfies ThanksView, role });
});

thanks.post("/api/thanks/:id/lock", requireUser, async (c) => {
  const id = c.req.param("id");
  const userId = c.get("user").id;
  const t = await getThanks(c.env.DB, id);
  if (t && (await isBlocked(c.env.DB, userId, t.author_id))) throw new HttpError(404, "not_found");
  await lockThanks(c.env.DB, id, userId);
  const row = await getThanksRow(c.env.DB, id);
  if (!row) throw new HttpError(404, "not_found");
  return c.json({ thanks: toThanksView(row) });
});

/**
 * Pagination caveat: `before` is an exclusive locked_at (ms). Rows are ordered by
 * (locked_at DESC, id DESC), but the cursor carries only locked_at, so rows sharing
 * the exact locked_at of a page boundary may be skipped on the next page (ms-level ties are rare).
 */
thanks.get("/api/wall", async (c) => {
  const beforeQ = Number(c.req.query("before"));
  const before = c.req.query("before") !== undefined && Number.isFinite(beforeQ) ? beforeQ : null;
  const limQ = Number(c.req.query("limit") ?? 200);
  const limit = Math.min(200, Math.max(1, Number.isFinite(limQ) ? Math.floor(limQ) : 200));
  const rows = await wallPage(c.env.DB, before, limit);
  const locks: WallLock[] = rows.map((r) => {
    const show = r.is_public === 1 && !containsBanned(r.content);
    return {
      id: r.id,
      color: r.authorColor as HanbokColor,
      text: show ? r.content : null,
      authorNick: show ? r.authorNick : null,
      lockedAt: r.locked_at,
    };
  });
  const next = locks.length === limit ? locks[locks.length - 1].lockedAt : null;
  c.header("Cache-Control", "public, max-age=30");
  return c.json({ locks, next });
});
