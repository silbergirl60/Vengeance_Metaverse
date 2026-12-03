import { SELF, env } from "cloudflare:test";
import { it, expect } from "vitest";
import { newRecoveryCode, newDeviceKey, newId, hashKey } from "../src/worker/identity/keys";
import { signupBucket } from "../src/worker/identity/routes";

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  SELF.fetch("https://example.com" + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
const me = (headers: Record<string, string>) => SELF.fetch("https://example.com/api/me", { headers });
const mk = (headers: Record<string, string> = {}, nickname = "토끼") =>
  post("/api/users", { nickname, species: "bird", color: "dahong" }, headers);

it("creates user and authenticates with device key", async () => {
  const res = await mk({ "CF-Connecting-IP": "1.1.1.1" });
  expect(res.status).toBe(201);
  const body = (await res.json()) as any;
  const r = await me({ Authorization: `Device ${body.deviceKey}` });
  expect(r.status).toBe(200);
  expect(((await r.json()) as any).user.id).toBe(body.user.id);
  expect((await me({ Authorization: "Device nope" })).status).toBe(401);
  expect((await me({})).status).toBe(401);
});

it("rejects species other than bird|mouse", async () => {
  const res = await post("/api/users", { nickname: "a", species: "cat", color: "dahong" });
  expect(res.status).toBe(400);
});

it("rejects unknown hanbok color", async () => {
  const res = await post("/api/users", { nickname: "a", species: "bird", color: "blue" });
  expect(res.status).toBe(400);
});

it("recovery code yields a second working device key", async () => {
  const a = (await (await mk({ "CF-Connecting-IP": "2.2.2.2" })).json()) as any;
  const res = await post("/api/recover", { code: a.recoveryCode.toLowerCase().replaceAll("-", "") });
  expect(res.status).toBe(200);
  const b = (await res.json()) as any;
  expect(b.deviceKey).not.toBe(a.deviceKey);
  for (const k of [a.deviceKey, b.deviceKey]) {
    const r = (await (await me({ Authorization: `Device ${k}` })).json()) as any;
    expect(r.user.id).toBe(a.user.id);
  }
  expect((await post("/api/recover", { code: "AAAA-AAAA-AAAA" })).status).toBe(404);
});

it("recovery code format", () => {
  expect(newRecoveryCode()).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  expect(newDeviceKey()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(newId()).toMatch(/^[0-9A-Za-z]{16}$/);
});

it("limits 30 new users per IPv4 per day (carrier NAT)", async () => {
  const h = { "CF-Connecting-IP": "3.3.3.3" };
  for (let i = 0; i < 30; i++) expect((await mk(h)).status).toBe(201);
  expect((await mk(h)).status).toBe(429);
  expect((await mk({ "CF-Connecting-IP": "3.3.3.4" })).status).toBe(201);
});

it("limits 10 new users per IPv6 /64 per day, across addresses in the prefix", async () => {
  for (let i = 0; i < 10; i++) expect((await mk({ "CF-Connecting-IP": `2001:db8:aa:1::${(i + 1).toString(16)}` })).status).toBe(201);
  // same /64 written differently (leading zeros, full form, uppercase) → same bucket
  expect((await mk({ "CF-Connecting-IP": "2001:0DB8:00aa:0001:ffff:1:2:3" })).status).toBe(429);
  expect((await mk({ "CF-Connecting-IP": "2001:db8:aa:2::1" })).status).toBe(201); // other /64
  const row = await env.DB.prepare("SELECT count FROM ip_daily WHERE ip='2001:db8:aa:1::/64'").first<{ count: number }>();
  expect(row!.count).toBe(11);
});

it("signupBucket normalizes IPv6 to its /64 and keeps IPv4 as-is", () => {
  expect(signupBucket("1.2.3.4")).toEqual({ key: "1.2.3.4", cap: 30 });
  expect(signupBucket("2001:db8::1")).toEqual({ key: "2001:db8:0:0::/64", cap: 10 });
  expect(signupBucket("::1")).toEqual({ key: "0:0:0:0::/64", cap: 10 });
  expect(signupBucket("fe80::1%eth0").key).toBe("fe80:0:0:0::/64");
  expect(signupBucket("2001:db8:1:2:3::").key).toBe("2001:db8:1:2::/64");
});

it("missing CF-Connecting-IP counts as 'unknown'", async () => {
  await mk();
  const row = await env.DB.prepare("SELECT count FROM ip_daily WHERE ip='unknown'").first<{ count: number }>();
  expect(row!.count).toBeGreaterThanOrEqual(1);
});

it("stores only hashes", async () => {
  const a = (await (await mk({ "CF-Connecting-IP": "4.4.4.4" })).json()) as any;
  const dk = await env.DB.prepare("SELECT key_hash FROM device_keys WHERE user_id=?").bind(a.user.id).first<any>();
  expect(dk.key_hash).not.toBe(a.deviceKey);
  expect(dk.key_hash).toBe(await hashKey(a.deviceKey));
  const u = await env.DB.prepare("SELECT recovery_hash FROM users WHERE id=?").bind(a.user.id).first<any>();
  expect(u.recovery_hash).not.toBe(a.recoveryCode);
  expect(u.recovery_hash).not.toBe(a.recoveryCode.replaceAll("-", ""));
});

const attrs = (c: string | null) => (c ?? "").split("; ").sort();

it("sets sk cookie on create, recover and session", async () => {
  const a = await mk({ "CF-Connecting-IP": "5.5.5.5" });
  const body = (await a.json()) as any;
  const want = attrs(`sk=${body.deviceKey}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=31536000`);
  expect(attrs(a.headers.get("set-cookie"))).toEqual(want);
  const r = await post("/api/recover", { code: body.recoveryCode });
  const rb = (await r.json()) as any;
  expect(attrs(r.headers.get("set-cookie"))).toEqual(attrs(`sk=${rb.deviceKey}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=31536000`));
  const s = await post("/api/session", {}, { Authorization: `Device ${body.deviceKey}` });
  expect(s.status).toBe(204);
  expect(attrs(s.headers.get("set-cookie"))).toEqual(want);
  expect((await post("/api/session", {})).status).toBe(401);
});

it("cookie alone does not authenticate JSON API", async () => {
  const a = (await (await mk({ "CF-Connecting-IP": "6.6.6.6" })).json()) as any;
  expect((await me({ Cookie: `sk=${a.deviceKey}` })).status).toBe(401);
});

it("POST /api/session/key returns the cookie's key only with X-Sasohan: 1 and a valid cookie", async () => {
  const a = (await (await mk({ "CF-Connecting-IP": "6.6.7.7" })).json()) as any;
  const sk = (headers: Record<string, string>) => post("/api/session/key", {}, headers);
  expect((await sk({ Cookie: `sk=${a.deviceKey}` })).status).toBe(403);
  expect((await sk({ Cookie: `sk=${a.deviceKey}`, "X-Sasohan": "0" })).status).toBe(403);
  expect((await sk({ "X-Sasohan": "1" })).status).toBe(404);
  expect((await sk({ "X-Sasohan": "1", Cookie: "sk=bogus" })).status).toBe(404);
  const ok = await sk({ "X-Sasohan": "1", Cookie: `sk=${a.deviceKey}` });
  expect(ok.status).toBe(200);
  expect(await ok.json()).toEqual({ deviceKey: a.deviceKey, user: a.user });
});
