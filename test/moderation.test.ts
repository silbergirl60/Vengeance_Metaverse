import { env } from "cloudflare:test";
import { it, expect } from "vitest";
import { call, user } from "./helpers";
import { SELF } from "cloudflare:test";

const mk = async (key: string) =>
  ((await (await call("POST", "/api/grudges", key, { recipientNick: "철수", content: "빌린 우산", condition: "돌려주면" })).json()) as any).grudge.id as string;
const admin = (method: string, path: string, token?: string, accept = "application/json") =>
  SELF.fetch("https://example.com" + path, { method, headers: { Accept: accept, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
const T = "test-admin-token";

it("3 distinct reporters hide grudge; link → 404", async () => {
  const a = await user("작성자");
  const id = await mk(a.key);
  for (const n of ["가", "나", "다"]) {
    const u = await user(n);
    expect((await call("POST", "/api/reports", u.key, { type: "grudge", id })).status).toBe(204);
  }
  expect((await call("GET", `/api/grudges/${id}`, a.key)).status).toBe(404);
});

it("same reporter twice counts once; author cannot report; bad input", async () => {
  const a = await user("작성자");
  const id = await mk(a.key);
  const r = await user("신고자");
  await call("POST", "/api/reports", r.key, { type: "grudge", id });
  await call("POST", "/api/reports", r.key, { type: "grudge", id });
  const o1 = await user("둘");
  await call("POST", "/api/reports", o1.key, { type: "grudge", id });
  expect((await call("GET", `/api/grudges/${id}`, a.key)).status).toBe(200);
  expect((await call("POST", "/api/reports", a.key, { type: "grudge", id })).status).toBe(403);
  expect((await call("POST", "/api/reports", r.key, { type: "x", id })).status).toBe(400);
  expect((await call("POST", "/api/reports", r.key, { type: "grudge", id: "nope" })).status).toBe(404);
  expect((await call("POST", "/api/reports", undefined, { type: "grudge", id })).status).toBe(401);
});

it("blocked author link → 404 for blocker, 200 for others", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const o = await user("남");
  const id = await mk(a.key);
  expect((await call("POST", "/api/blocks", a.key, { grudgeId: id })).status).toBe(403);
  expect((await call("POST", "/api/blocks", r.key, { grudgeId: "nope" })).status).toBe(404);
  expect((await call("POST", "/api/blocks", r.key, { grudgeId: id })).status).toBe(204);
  expect((await call("POST", "/api/blocks", r.key, { grudgeId: id })).status).toBe(204);
  expect((await call("GET", `/api/grudges/${id}`, r.key)).status).toBe(404);
  expect((await call("GET", `/api/grudges/${id}`, o.key)).status).toBe(200);
});

it("bound stranger cannot block", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const s = await user("낯선이");
  const id = await mk(a.key);
  await env.DB.prepare("UPDATE grudges SET recipient_id = ? WHERE id = ?").bind(r.id, id).run();
  expect((await call("POST", "/api/blocks", s.key, { grudgeId: id })).status).toBe(403);
});

it("admin endpoints require token", async () => {
  expect((await admin("GET", "/admin/reports")).status).toBe(401);
  expect((await admin("GET", "/admin/reports", "wrong")).status).toBe(401);
  expect((await admin("POST", "/admin/grudge/x/hide", "wrong")).status).toBe(401);
  expect((await admin("DELETE", "/admin/grudge/x", "wrong")).status).toBe(401);
  expect((await admin("GET", "/admin/reports", T)).status).toBe(200);
  const html = await admin("GET", "/admin/reports", undefined, "text/html");
  expect(html.status).toBe(200);
  expect(html.headers.get("content-type")).toContain("text/html");
  expect((await admin("DELETE", "/admin/foo/x", T)).status).toBe(400);
});

it("admin lists reported, hide/unhide restores, delete removes", async () => {
  const a = await user("작성자");
  const id = await mk(a.key);
  const r = await user("신고자");
  await call("POST", "/api/reports", r.key, { type: "grudge", id });
  const list = (await (await admin("GET", "/admin/reports", T)).json()) as any;
  const item = list.items.find((i: any) => i.id === id);
  expect(item.type).toBe("grudge");
  expect(item.reports).toBe(1);
  expect(item.hidden).toBe(0);
  expect((await admin("POST", `/admin/grudge/${id}/hide`, T)).status).toBe(204);
  expect((await call("GET", `/api/grudges/${id}`, a.key)).status).toBe(404);
  expect((await admin("POST", `/admin/grudge/${id}/unhide`, T)).status).toBe(204);
  expect((await call("GET", `/api/grudges/${id}`, a.key)).status).toBe(200);
  expect((await admin("DELETE", `/admin/grudge/${id}`, T)).status).toBe(204);
  expect((await call("GET", `/api/grudges/${id}`, a.key)).status).toBe(404);
  expect((await admin("DELETE", `/admin/grudge/${id}`, T)).status).toBe(404);
  const after = (await (await admin("GET", "/admin/reports", T)).json()) as any;
  expect(after.items.find((i: any) => i.id === id)).toBeUndefined();
});

it("thanks reports hide; lock on hidden thanks → 404", async () => {
  const a = await user("작성자");
  const t = ((await (await call("POST", "/api/thanks", a.key, { recipientNick: "영희", content: "고마워" })).json()) as any).thanks.id as string;
  for (const n of ["가", "나", "다"]) {
    const u = await user(n);
    await call("POST", "/api/reports", u.key, { type: "thanks", id: t });
  }
  const l = await user("잠금");
  expect((await call("POST", `/api/thanks/${t}/lock`, l.key)).status).toBe(404);
});

it("locked thanks: only the bound recipient may report; strangers 403; sent: any non-author", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const s = await user("행인");
  const mkT = async () => ((await (await call("POST", "/api/thanks", a.key, { recipientNick: "영희", content: "고마워" })).json()) as any).thanks.id as string;
  const open = await mkT();
  expect((await call("POST", "/api/reports", s.key, { type: "thanks", id: open })).status).toBe(204);
  expect((await call("POST", "/api/reports", a.key, { type: "thanks", id: open })).status).toBe(403);
  const t = await mkT();
  expect((await call("POST", `/api/thanks/${t}/lock`, r.key)).status).toBe(200);
  expect((await call("POST", "/api/reports", s.key, { type: "thanks", id: t })).status).toBe(403);
  expect((await call("POST", "/api/reports", a.key, { type: "thanks", id: t })).status).toBe(403);
  expect((await call("POST", "/api/reports", r.key, { type: "thanks", id: t })).status).toBe(204);
});

it("a reporter may file at most 20 reports per KST day → 429 report_limit", async () => {
  const a = await user("작성자");
  const rep = await user("신고왕");
  await env.DB.prepare("INSERT INTO reports(target_type, target_id, reporter_id, created_at) VALUES('grudge', 'old', ?, ?)")
    .bind(rep.id, Date.now() - 2 * 86_400_000)
    .run(); // yesterday's reports don't count
  for (let i = 0; i < 20; i++) {
    await env.DB.prepare("INSERT INTO reports(target_type, target_id, reporter_id, created_at) VALUES('grudge', ?, ?, ?)")
      .bind(`x${i}`, rep.id, Date.now())
      .run();
  }
  const id = await mk(a.key);
  const res = await call("POST", "/api/reports", rep.key, { type: "grudge", id });
  expect(res.status).toBe(429);
  expect(await res.json()).toEqual({ error: "rate_limited", reason: "report_limit" });
  const other = await user("보통");
  expect((await call("POST", "/api/reports", other.key, { type: "grudge", id })).status).toBe(204);
});
