import type { Thanks } from "../../shared/types";
import { HttpError } from "../grudges/repo";
import { AUTHOR_COLS, type ThanksRow } from "./view";

export async function getThanks(db: D1Database, id: string): Promise<Thanks | null> {
  return db.prepare("SELECT * FROM thanks WHERE id = ?").bind(id).first<Thanks>();
}

export async function getThanksRow(db: D1Database, id: string): Promise<ThanksRow | null> {
  return db
    .prepare(`SELECT t.*, ${AUTHOR_COLS} FROM thanks t JOIN users u ON u.id = t.author_id WHERE t.id = ?`)
    .bind(id)
    .first<ThanksRow>();
}

/**
 * The first non-author user to call this becomes the recipient. Race-safe via a
 * conditional UPDATE. Throws 404 (missing), 403 (author), 409 (already locked / lost race).
 */
export async function lockThanks(db: D1Database, id: string, userId: string): Promise<void> {
  const now = Date.now();
  const r = await db
    .prepare("UPDATE thanks SET state = 'locked', recipient_id = ?, locked_at = ? WHERE id = ? AND state = 'sent' AND hidden = 0 AND author_id != ?")
    .bind(userId, now, id, userId)
    .run();
  if (r.meta.changes > 0) return;
  const t = await getThanks(db, id);
  if (!t || t.hidden === 1) throw new HttpError(404, "not_found");
  if (t.author_id === userId) throw new HttpError(403, "forbidden");
  throw new HttpError(409, "conflict");
}

export type WallRow = { id: string; content: string; is_public: 0 | 1; locked_at: number; authorNick: string; authorColor: string };

/** Locked, non-hidden thanks, newest first. `before` is exclusive. */
export async function wallPage(db: D1Database, before: number | null, limit: number): Promise<WallRow[]> {
  const sql = `SELECT t.id, t.content, t.is_public, t.locked_at, ${AUTHOR_COLS} FROM thanks t JOIN users u ON u.id = t.author_id WHERE t.state = 'locked' AND t.hidden = 0${
    before === null ? "" : " AND t.locked_at < ?"
  } ORDER BY t.locked_at DESC, t.id DESC LIMIT ?`;
  const stmt = db.prepare(sql);
  const res = await (before === null ? stmt.bind(limit) : stmt.bind(before, limit)).all<WallRow>();
  return res.results;
}
