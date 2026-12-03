import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import { DAILY_NEW_USERS_PER_IP, MAX_NICK_LEN } from "../../shared/limits";
import type { HanbokColor, PublicUser, Species } from "../../shared/types";
import { hashKey, newDeviceKey, newId, newRecoveryCode, normalizeRecoveryCode } from "./keys";
import { requireUser, type AppEnv } from "./middleware";

const SPECIES: Species[] = ["bird", "mouse"];
const COLORS: HanbokColor[] = ["dahong", "jjok", "songhwa", "yeondu", "bunhong"];

// Temporary: length-only check; replaced by Task 3's validateNickname.
function validateNickname(n: unknown): n is string {
  if (typeof n !== "string") return false;
  const t = n.trim();
  if (!t) return false;
  return [...new Intl.Segmenter("ko", { granularity: "grapheme" }).segment(t)].length <= MAX_NICK_LEN;
}

function kstDay(): string {
  return new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
}

function setSessionCookie(c: Parameters<typeof setCookie>[0], key: string) {
  setCookie(c, "sk", key, { httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: 31536000 });
}

export const identity = new Hono<AppEnv>();

identity.post("/api/users", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || !validateNickname(body.nickname) || !SPECIES.includes(body.species) || !COLORS.includes(body.color)) {
    return c.json({ error: "invalid" }, 400);
  }
  const ip = c.req.header("CF-Connecting-IP") ?? "unknown";
  const row = await c.env.DB.prepare(
    "INSERT INTO ip_daily(ip, day, count) VALUES(?, ?, 1) ON CONFLICT(ip, day) DO UPDATE SET count = count + 1 RETURNING count",
  )
    .bind(ip, kstDay())
    .first<{ count: number }>();
  if (!row || row.count > DAILY_NEW_USERS_PER_IP) return c.json({ error: "rate_limited" }, 429);

  const user: PublicUser = { id: newId(), nickname: body.nickname.trim(), species: body.species, color: body.color };
  const deviceKey = newDeviceKey();
  const recoveryCode = newRecoveryCode();
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO users(id, nickname, species, color, recovery_hash, created_at) VALUES(?,?,?,?,?,?)",
    ).bind(user.id, user.nickname, user.species, user.color, await hashKey(normalizeRecoveryCode(recoveryCode)), Date.now()),
    c.env.DB.prepare("INSERT INTO device_keys(key_hash, user_id) VALUES(?,?)").bind(await hashKey(deviceKey), user.id),
  ]);
  // Task 8: bumpVisitors(c.env)
  setSessionCookie(c, deviceKey);
  return c.json({ user, deviceKey, recoveryCode }, 201);
});

identity.post("/api/recover", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.code !== "string") return c.json({ error: "not_found" }, 404);
  const user = await c.env.DB.prepare("SELECT id, nickname, species, color FROM users WHERE recovery_hash = ?")
    .bind(await hashKey(normalizeRecoveryCode(body.code)))
    .first<PublicUser>();
  if (!user) return c.json({ error: "not_found" }, 404);
  const deviceKey = newDeviceKey();
  await c.env.DB.prepare("INSERT INTO device_keys(key_hash, user_id) VALUES(?,?)")
    .bind(await hashKey(deviceKey), user.id)
    .run();
  setSessionCookie(c, deviceKey);
  return c.json({ user, deviceKey });
});

identity.get("/api/me", requireUser, (c) => c.json({ user: c.get("user") }));

identity.post("/api/session", requireUser, (c) => {
  const m = /^Device (\S+)$/.exec(c.req.header("Authorization") ?? "");
  setSessionCookie(c, m![1]);
  return c.body(null, 204);
});
