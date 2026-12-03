import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import { DAILY_NEW_USERS_PER_IPV4, DAILY_NEW_USERS_PER_IPV6_64 } from "../../shared/limits";
import type { HanbokColor, PublicUser, Species } from "../../shared/types";
import { bumpVisitors } from "../counter/routes";
import { kstDay } from "../time";
import { validateNickname } from "../moderation/text";
import { hashKey, newDeviceKey, newId, newRecoveryCode, normalizeRecoveryCode } from "./keys";
import { requireUser, userFromKey, type AppEnv } from "./middleware";
import { getCookie } from "hono/cookie";

const SPECIES: Species[] = ["bird", "mouse"];
const COLORS: HanbokColor[] = ["dahong", "jjok", "songhwa", "yeondu", "bunhong"];

function setSessionCookie(c: Parameters<typeof setCookie>[0], key: string) {
  setCookie(c, "sk", key, { httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: 31536000 });
}

/**
 * Signup rate-limit bucket for a client IP: IPv4 (and anything unparsable) as-is with the IPv4 cap;
 * IPv6 keyed by its /64 prefix (first 4 hextets, expanded and normalized) with the /64 cap.
 */
export function signupBucket(ip: string): { key: string; cap: number } {
  if (!ip.includes(":")) return { key: ip, cap: DAILY_NEW_USERS_PER_IPV4 };
  const addr = ip.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  const [head, tail] = addr.includes("::") ? addr.split("::", 2) : [addr, null];
  const hs = head ? head.split(":") : [];
  const ts = tail ? tail.split(":") : [];
  // an embedded IPv4 tail (::ffff:1.2.3.4) counts as two hextets
  const width = (xs: string[]) => xs.reduce((n, x) => n + (x.includes(".") ? 2 : 1), 0);
  const full = tail === null ? hs : [...hs, ...Array(Math.max(0, 8 - width(hs) - width(ts))).fill("0"), ...ts];
  const prefix = full.slice(0, 4).map((x) => (x.replace(/^0+(?=.)/, "") || "0"));
  while (prefix.length < 4) prefix.push("0");
  return { key: `${prefix.join(":")}::/64`, cap: DAILY_NEW_USERS_PER_IPV6_64 };
}

export const identity = new Hono<AppEnv>();

identity.post("/api/users", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || !SPECIES.includes(body.species) || !COLORS.includes(body.color) || typeof body.nickname !== "string") {
    return c.json({ error: "invalid" }, 400);
  }
  const nick = validateNickname(body.nickname);
  if (!nick.ok) return c.json({ error: "invalid", reason: nick.reason }, 400);
  const bucket = signupBucket(c.req.header("CF-Connecting-IP") ?? "unknown");
  const row = await c.env.DB.prepare(
    "INSERT INTO ip_daily(ip, day, count) VALUES(?, ?, 1) ON CONFLICT(ip, day) DO UPDATE SET count = count + 1 RETURNING count",
  )
    .bind(bucket.key, kstDay())
    .first<{ count: number }>();
  if (!row || row.count > bucket.cap) return c.json({ error: "rate_limited" }, 429);

  const user: PublicUser = { id: newId(), nickname: nick.value, species: body.species, color: body.color };
  const deviceKey = newDeviceKey();
  const recoveryCode = newRecoveryCode();
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO users(id, nickname, species, color, recovery_hash, created_at) VALUES(?,?,?,?,?,?)",
    ).bind(user.id, user.nickname, user.species, user.color, await hashKey(normalizeRecoveryCode(recoveryCode)), Date.now()),
    c.env.DB.prepare("INSERT INTO device_keys(key_hash, user_id) VALUES(?,?)").bind(await hashKey(deviceKey), user.id),
  ]);
  c.executionCtx.waitUntil(bumpVisitors(c.env));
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

/**
 * Hands the SPA the device key behind its `sk` cookie (set by a link page), so identity survives the
 * link page → SPA hop even when storage was empty. The custom header can't be sent cross-site without
 * a CORS preflight (which we never grant), so a third-party page can't read the key.
 */
identity.post("/api/session/key", async (c) => {
  if (c.req.header("X-Sasohan") !== "1") return c.json({ error: "forbidden", reason: "forbidden" }, 403);
  const key = getCookie(c, "sk") ?? "";
  const user = await userFromKey(c.env.DB, key);
  if (!user) return c.json({ error: "not_found", reason: "not_found" }, 404);
  return c.json({ deviceKey: key, user });
});
