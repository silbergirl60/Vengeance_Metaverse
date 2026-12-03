import { Hono } from "hono";
import { DAILY_WRITE_LIMIT, MAX_COND_LEN, MAX_GRUDGE_LEN, OPEN_PER_RECIPIENT } from "../../shared/limits";
import type { GrudgeView, ThanksView } from "../../shared/types";
import { newId } from "../identity/keys";
import { optionalUser, requireUser, type AppEnv } from "../identity/middleware";
import { dailyWriteCount, isBlocked } from "../moderation/limits";
import { validateNickname, validateText } from "../moderation/text";
import { AUTHOR_COLS, toGrudgeView, toThanksView, type GrudgeRow, type ThanksRow } from "../thanks/view";
import { applyTransition, getGrudgeRow, HttpError, unresolvedToRecipient } from "./repo";
import { roleOf, type GrudgeAction } from "./state";

export const grudges = new Hono<AppEnv>();

grudges.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.reason, reason: err.reason }, err.status);
  throw err;
});

grudges.post("/api/grudges", requireUser, async (c) => {
  const user = c.get("user");
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.recipientNick !== "string" || typeof body.content !== "string" || typeof body.condition !== "string") {
    return c.json({ error: "invalid", reason: "invalid" }, 400);
  }
  const nick = validateNickname(body.recipientNick);
  const content = validateText(body.content, MAX_GRUDGE_LEN);
  const cond = validateText(body.condition, MAX_COND_LEN);
  for (const r of [nick, content, cond]) {
    if (!r.ok) return c.json({ error: "invalid", reason: r.reason }, 400);
  }
  if (!nick.ok || !content.ok || !cond.ok) return c.json({ error: "invalid", reason: "invalid" }, 400);

  if ((await dailyWriteCount(c.env.DB, user.id)) >= DAILY_WRITE_LIMIT) {
    return c.json({ error: "rate_limited", reason: "daily_limit" }, 429);
  }
  if ((await unresolvedToRecipient(c.env.DB, user.id, nick.value)) >= OPEN_PER_RECIPIENT) {
    return c.json({ error: "rate_limited", reason: "per_recipient_limit" }, 429);
  }

  const id = newId(16);
  const now = Date.now();
  await c.env.DB.prepare(
    "INSERT INTO grudges(id, author_id, recipient_nick, recipient_id, content, condition, state, burn_public, hidden, created_at, updated_at, burned_at) VALUES(?,?,?,NULL,?,?,'written',NULL,0,?,?,NULL)",
  )
    .bind(id, user.id, nick.value, content.value, cond.value, now, now)
    .run();
  const row = (await getGrudgeRow(c.env.DB, id))!;
  return c.json({ grudge: toGrudgeView(row), link: `/g/${id}` }, 201);
});

grudges.get("/api/grudges/:id", optionalUser, async (c) => {
  const id = c.req.param("id");
  const user = c.get("user") ?? null;
  let row = await getGrudgeRow(c.env.DB, id);
  if (!row || row.hidden === 1) return c.json({ error: "not_found", reason: "not_found" }, 404);
  if (user && (await isBlocked(c.env.DB, user.id, row.author_id))) {
    return c.json({ error: "not_found", reason: "not_found" }, 404);
  }
  const role = roleOf(row, user?.id ?? null);
  if (role === "recipient" && user) {
    try {
      const next = await applyTransition(c.env.DB, id, "open", user.id);
      row = { ...row, state: next.state, updated_at: next.updated_at };
    } catch (e) {
      // lost a race with another transition: serve the fresh row instead
      if (!(e instanceof HttpError) || e.status !== 409) throw e;
      row = (await getGrudgeRow(c.env.DB, id)) ?? row;
    }
  }
  return c.json({ grudge: toGrudgeView(row), role });
});

for (const action of ["accept", "decline", "resolve"] as const satisfies readonly GrudgeAction[]) {
  grudges.post(`/api/grudges/:id/${action}`, requireUser, async (c) => {
    await applyTransition(c.env.DB, c.req.param("id"), action, c.get("user").id);
    const row = (await getGrudgeRow(c.env.DB, c.req.param("id")))!;
    return c.json({ grudge: toGrudgeView(row) });
  });
}

grudges.delete("/api/grudges/:id", requireUser, async (c) => {
  await applyTransition(c.env.DB, c.req.param("id"), "delete", c.get("user").id);
  return c.body(null, 204);
});

grudges.get("/api/ledger", requireUser, async (c) => {
  const uid = c.get("user").id;
  const db = c.env.DB;
  const gSel = `SELECT g.*, ${AUTHOR_COLS} FROM grudges g JOIN users u ON u.id = g.author_id`;
  const tSel = `SELECT t.*, ${AUTHOR_COLS} FROM thanks t JOIN users u ON u.id = t.author_id`;
  const [written, owed, sent, received] = await db.batch([
    db.prepare(`${gSel} WHERE g.author_id = ? AND g.state != 'burned' ORDER BY g.created_at DESC`).bind(uid),
    db.prepare(`${gSel} WHERE g.recipient_id = ? AND g.state = 'promised' ORDER BY g.updated_at DESC`).bind(uid),
    db.prepare(`${tSel} WHERE t.author_id = ? ORDER BY t.created_at DESC`).bind(uid),
    db.prepare(`${tSel} WHERE t.recipient_id = ? AND t.hidden = 0 ORDER BY t.created_at DESC`).bind(uid),
  ]);
  return c.json({
    written: (written.results as GrudgeRow[]).map(toGrudgeView) satisfies GrudgeView[],
    owed: (owed.results as GrudgeRow[]).map(toGrudgeView),
    thanksSent: (sent.results as ThanksRow[]).map(toThanksView) satisfies ThanksView[],
    thanksReceived: (received.results as ThanksRow[]).map(toThanksView),
  });
});
