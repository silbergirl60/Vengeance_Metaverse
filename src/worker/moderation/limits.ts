import { kstDayStart } from "../time";

/** Grudges + thanks written by the user since KST midnight. */
export async function dailyWriteCount(db: D1Database, userId: string): Promise<number> {
  const since = kstDayStart();
  const row = await db
    .prepare(
      "SELECT (SELECT COUNT(*) FROM grudges WHERE author_id = ?1 AND created_at >= ?2) + (SELECT COUNT(*) FROM thanks WHERE author_id = ?1 AND created_at >= ?2) AS n",
    )
    .bind(userId, since)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export async function isBlocked(db: D1Database, blockerId: string, blockedId: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 AS x FROM blocks WHERE blocker_id = ? AND blocked_id = ?")
    .bind(blockerId, blockedId)
    .first();
  return row !== null;
}
