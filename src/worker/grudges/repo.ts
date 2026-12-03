import type { Grudge } from "../../shared/types";
import { AUTHOR_COLS, type GrudgeRow } from "../thanks/view";
import { roleOf, transition, type GrudgeAction } from "./state";

export class HttpError extends Error {
  constructor(
    public status: 400 | 403 | 404 | 409,
    public reason: string,
  ) {
    super(reason);
  }
}

export async function getGrudge(db: D1Database, id: string): Promise<Grudge | null> {
  return db.prepare("SELECT * FROM grudges WHERE id = ?").bind(id).first<Grudge>();
}

export async function getGrudgeRow(db: D1Database, id: string): Promise<GrudgeRow | null> {
  return db
    .prepare(`SELECT g.*, ${AUTHOR_COLS} FROM grudges g JOIN users u ON u.id = g.author_id WHERE g.id = ?`)
    .bind(id)
    .first<GrudgeRow>();
}

export async function unresolvedToRecipient(db: D1Database, authorId: string, nick: string): Promise<number> {
  const row = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM grudges WHERE author_id = ? AND recipient_nick = ? AND state IN ('written','delivered','promised')",
    )
    .bind(authorId, nick)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * Validates the transition for `userId` and applies it with a conditional write.
 * Throws HttpError (404 missing or hidden, 403 role, 409 bad state / lost race).
 * For "delete" the row is removed and the pre-delete grudge is returned.
 */
export async function applyTransition(
  db: D1Database,
  id: string,
  action: GrudgeAction,
  userId: string,
  opts: { burnPublic?: boolean } = {},
): Promise<Grudge> {
  const g = await getGrudge(db, id);
  if (!g || g.hidden === 1) throw new HttpError(404, "not_found");
  const role = roleOf(g, userId);
  if (role === "anon") throw new HttpError(403, "forbidden");
  const t = transition(g, action, role);
  if (!t.ok) throw new HttpError(t.status, t.status === 403 ? "forbidden" : "conflict");

  // No-op transition (e.g. repeat "open"): nothing to write.
  if (t.next === g.state && !t.bindRecipient && action !== "delete") return g;

  let changes: number;
  if (action === "delete") {
    const r = await db
      .prepare("DELETE FROM grudges WHERE id = ? AND author_id = ? AND state != 'burned'")
      .bind(id, userId)
      .run();
    changes = r.meta.changes;
    if (changes === 0) throw new HttpError(409, "conflict");
    return g;
  }

  const now = Date.now();
  const burnedAt = t.next === "burned" ? now : g.burned_at;
  const burnPublic: 0 | 1 | null = t.next === "burned" ? (opts.burnPublic ? 1 : 0) : g.burn_public;
  // Single conditional UPDATE (state guard) so concurrent transitions yield exactly one winner.
  const stmt = t.bindRecipient
    ? db
        .prepare(
          "UPDATE grudges SET state = ?, recipient_id = ?, updated_at = ?, burned_at = ? WHERE id = ? AND state = ? AND (recipient_id IS NULL OR recipient_id = ?)",
        )
        .bind(t.next, userId, now, burnedAt, id, g.state, userId)
    : db
        .prepare("UPDATE grudges SET state = ?, updated_at = ?, burned_at = ?, burn_public = ? WHERE id = ? AND state = ?")
        .bind(t.next, now, burnedAt, burnPublic, id, g.state);
  changes = (await stmt.run()).meta.changes;
  if (changes === 0) throw new HttpError(409, "conflict");
  return { ...g, state: t.next, recipient_id: t.bindRecipient ? userId : g.recipient_id, updated_at: now, burned_at: burnedAt, burn_public: burnPublic };
}
