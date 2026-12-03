import { Hono } from "hono";
import { DAILY_WRITE_LIMIT, MAX_COND_LEN, MAX_GRUDGE_LEN, OPEN_PER_RECIPIENT } from "../../shared/limits";
import type { GrudgeView, ThanksView } from "../../shared/types";
import { newId } from "../identity/keys";
import { optionalUser, requireUser, type AppEnv } from "../identity/middleware";
import { dailyWriteCount, isBlocked } from "../moderation/limits";
import { containsBanned, validateNickname, validateText } from "../moderation/text";
import { isPublicRoom, type BurnNotice } from "../../shared/protocol";
import type { CampfireRoom } from "../campfire/room";
import { AUTHOR_COLS, toGrudgeView, toThanksView, type GrudgeRow, type ThanksRow } from "../thanks/view";
import { applyTransition, getGrudge, getGrudgeRow, HttpError, unresolvedToRecipient } from "./repo";
import { roleOf, type GrudgeAction } from "./state";

export const grudges = new Hono<AppEnv>();

grudges.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.reason, reason: err.reason }, err.status);
  throw err;
});

/** 404 when the acting user has blocked the grudge's author (same as GET). */
async function assertNotBlocked(db: D1Database, id: string, userId: string): Promise<void> {
  const g = await getGrudge(db, id);
  if (g && (await isBlocked(db, userId, g.author_id))) throw new HttpError(404, "not_found");
}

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
  if (!row || row.hidden === 1 || row.state === "burned") return c.json({ error: "not_found", reason: "not_found" }, 404);
  if (user && (await isBlocked(c.env.DB, user.id, row.author_id))) {
    return c.json({ error: "not_found", reason: "not_found" }, 404);
  }
  const role = roleOf(row, user?.id ?? null);
  if (role === "recipient" && user && row.state === "written") {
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
    const id = c.req.param("id");
    await assertNotBlocked(c.env.DB, id, c.get("user").id);
    await applyTransition(c.env.DB, id, action, c.get("user").id);
    const row = await getGrudgeRow(c.env.DB, id);
    if (!row) throw new HttpError(404, "not_found");
    return c.json({ grudge: toGrudgeView(row) });
  });
}

grudges.post("/api/grudges/:id/burn", requireUser, async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => null)) as { public?: unknown; room?: unknown } | null;
  if (!body || typeof body.public !== "boolean" || typeof body.room !== "string") throw new HttpError(400, "invalid");
  const room = body.room;
  if (!isPublicRoom(room) && room !== `g-${id}`) throw new HttpError(400, "invalid_room");
  await assertNotBlocked(c.env.DB, id, c.get("user").id);
  // Atomic: state guard + burn_public + burned_at in one conditional UPDATE → only one caller gets here.
  await applyTransition(c.env.DB, id, "burn", c.get("user").id, { burnPublic: body.public });
  const row = await getGrudgeRow(c.env.DB, id);
  if (!row) throw new HttpError(404, "not_found");

  let notice: BurnNotice | null = null;
  // Hidden (e.g. reported while the burn was in flight) → announce the burn without its content.
  if (body.public && row.hidden !== 1 && ![row.content, row.condition, row.authorNick].some(containsBanned)) {
    notice = { text: row.content, cond: row.condition, nick: row.authorNick };
  }
  // Fire-and-forget: a DO failure must never change this response.
  const stub = c.env.ROOM.get(c.env.ROOM.idFromName(room)) as unknown as DurableObjectStub<CampfireRoom>;
  c.executionCtx.waitUntil(
    Promise.resolve()
      .then(() => stub.announceBurn(notice))
      .catch((e) => console.warn("announceBurn failed", room, e)),
  );
  return c.json({ grudge: toGrudgeView(row) });
});

grudges.delete("/api/grudges/:id", requireUser, async (c) => {
  const id = c.req.param("id");
  await assertNotBlocked(c.env.DB, id, c.get("user").id);
  await applyTransition(c.env.DB, id, "delete", c.get("user").id);
  return c.body(null, 204);
});

/** SQL guard: the viewer (?1) has not blocked the row's author. */
const notBlocked = (alias: string) => `NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = ?1 AND b.blocked_id = ${alias}.author_id)`;

grudges.get("/api/ledger", requireUser, async (c) => {
  const uid = c.get("user").id;
  const db = c.env.DB;
  const gSel = `SELECT g.*, ${AUTHOR_COLS} FROM grudges g JOIN users u ON u.id = g.author_id`;
  const tSel = `SELECT t.*, ${AUTHOR_COLS} FROM thanks t JOIN users u ON u.id = t.author_id`;
  const [written, owed, sent, received] = await db.batch([
    db.prepare(`${gSel} WHERE g.author_id = ? AND g.state != 'burned' AND g.hidden = 0 ORDER BY g.created_at DESC`).bind(uid),
    db
      .prepare(
        `${gSel} WHERE g.recipient_id = ?1 AND g.state IN ('promised','resolved') AND g.hidden = 0 AND ${notBlocked("g")} ORDER BY g.updated_at DESC`,
      )
      .bind(uid),
    db.prepare(`${tSel} WHERE t.author_id = ? ORDER BY t.created_at DESC`).bind(uid),
    db.prepare(`${tSel} WHERE t.recipient_id = ?1 AND t.hidden = 0 AND ${notBlocked("t")} ORDER BY t.created_at DESC`).bind(uid),
  ]);
  return c.json({
    written: (written.results as GrudgeRow[]).map(toGrudgeView) satisfies GrudgeView[],
    owed: (owed.results as GrudgeRow[]).map(toGrudgeView),
    thanksSent: (sent.results as ThanksRow[]).map(toThanksView) satisfies ThanksView[],
    thanksReceived: (received.results as ThanksRow[]).map(toThanksView),
  });
});
