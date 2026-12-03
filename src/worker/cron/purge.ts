import { PURGE_DAYS } from "../../shared/limits";
import { kstDay } from "../time";

const DAY_MS = 86_400_000;

/**
 * Permanently deletes grudges burned more than PURGE_DAYS ago (burned_at < now - PURGE_DAYS days)
 * together with their reports, and prunes ip_daily rows whose KST `day` is
 * earlier than the KST date of (now - 2 days) (i.e. keeps today, yesterday, and 2 days ago).
 * Returns the number of grudges deleted.
 */
export async function purgeBurned(db: D1Database, now: number): Promise<number> {
  const cutoff = now - PURGE_DAYS * DAY_MS;
  const [, grudgeDel] = await db.batch([
    db
      .prepare(
        "DELETE FROM reports WHERE target_type='grudge' AND target_id IN (SELECT id FROM grudges WHERE burned_at IS NOT NULL AND burned_at < ?)",
      )
      .bind(cutoff),
    db.prepare("DELETE FROM grudges WHERE burned_at IS NOT NULL AND burned_at < ?").bind(cutoff),
    db.prepare("DELETE FROM ip_daily WHERE day < ?").bind(kstDay(now - 2 * DAY_MS)),
  ]);
  return grudgeDel.meta.changes;
}
