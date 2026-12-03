import { env } from "cloudflare:test";
import { it, expect } from "vitest";
import { call, user } from "./helpers";

const send = (key: string, over: Record<string, unknown> = {}) =>
  call("POST", "/api/thanks", key, { recipientNick: "영희", content: "도와줘서 고마워", ...over });
const create = async (key: string, over: Record<string, unknown> = {}) => ((await (await send(key, over)).json()) as any).thanks.id as string;

it("create returns 201 with link, default private", async () => {
  const a = await user("작성자");
  const res = await send(a.key);
  expect(res.status).toBe(201);
  const b = (await res.json()) as any;
  expect(b.link).toBe(`/t/${b.thanks.id}`);
  expect(b.thanks.is_public).toBe(0);
  expect(b.thanks.state).toBe("sent");
  expect(b.thanks.author_id).toBeUndefined();
});

it("validation: banned 400, too long 400, daily limit 429, unauthenticated 401", async () => {
  const a = await user("작성자");
  expect(((await (await send(a.key, { content: "씨발" })).json()) as any).reason).toBe("banned");
  expect((await send(a.key, { content: "가".repeat(61) })).status).toBe(400);
  expect((await send(a.key, { recipientNick: "가".repeat(13) })).status).toBe(400);
  expect((await call("POST", "/api/thanks", a.key, { recipientNick: "x" })).status).toBe(400);
  expect((await send("")).status).toBe(401);
  for (let i = 0; i < 20; i++) await send(a.key);
  const over = await send(a.key);
  expect(over.status).toBe(429);
  expect(((await over.json()) as any).reason).toBe("daily_limit");
});

it("GET roles; no state change; hidden/blocked → 404", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const id = await create(a.key);
  const get = async (k?: string) => (await (await call("GET", `/api/thanks/${id}`, k)).json()) as any;
  expect((await get(a.key)).role).toBe("author");
  expect((await get()).role).toBe("anon");
  const v = await get(r.key);
  expect(v.role).toBe("recipient");
  expect(v.thanks.state).toBe("sent");
  expect((await call("POST", `/api/thanks/${id}/lock`, r.key)).status).toBe(200);
  expect((await get(r.key)).role).toBe("recipient");
  const s = await user("제삼자");
  expect((await get(s.key)).role).toBe("stranger");
  await env.DB.prepare("INSERT INTO blocks(blocker_id, blocked_id) VALUES(?,?)").bind(s.id, a.id).run();
  expect((await call("GET", `/api/thanks/${id}`, s.key)).status).toBe(404);
  await env.DB.prepare("DELETE FROM blocks").run();
  await env.DB.prepare("UPDATE thanks SET hidden=1 WHERE id=?").bind(id).run();
  expect((await call("GET", `/api/thanks/${id}`, r.key)).status).toBe(404);
  expect((await call("GET", "/api/thanks/nope", r.key)).status).toBe(404);
});

it("lock by recipient puts it on wall; private → text null", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const id = await create(a.key);
  const res = await call("POST", `/api/thanks/${id}/lock`, r.key);
  expect(res.status).toBe(200);
  const t = ((await res.json()) as any).thanks;
  expect(t.state).toBe("locked");
  expect(t.locked_at).toBeGreaterThan(0);
  const wall = (await (await call("GET", "/api/wall")).json()) as any;
  const item = wall.locks.find((l: any) => l.id === id);
  expect(item.text).toBeNull();
  expect(item.authorNick).toBeNull();
  expect(item.lockedAt).toBe(t.locked_at);
  expect(item.color).toBeTruthy();
});

it("public lock shows text and authorNick; color is author's", async () => {
  const a = await user("작성자", "jjok");
  const r = await user("받는이");
  const id = await create(a.key, { isPublic: true });
  await call("POST", `/api/thanks/${id}/lock`, r.key);
  const wall = (await (await call("GET", "/api/wall")).json()) as any;
  const item = wall.locks.find((l: any) => l.id === id);
  expect(item.text).toBe("도와줘서 고마워");
  expect(item.authorNick).toBe("작성자");
  const au = await env.DB.prepare("SELECT color FROM users WHERE id=?").bind(a.id).first<any>();
  expect(item.color).toBe(au.color);
});

it("public lock whose text now matches banned list → text null", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const id = await create(a.key, { isPublic: true });
  await call("POST", `/api/thanks/${id}/lock`, r.key);
  await env.DB.prepare("UPDATE thanks SET content='씨발' WHERE id=?").bind(id).run();
  const wall = (await (await call("GET", "/api/wall")).json()) as any;
  const item = wall.locks.find((l: any) => l.id === id);
  expect(item.text).toBeNull();
  expect(item.authorNick).toBeNull();
});

it("author cannot lock own thanks → 403; second locker 409; same user re-lock 409; anon 401; missing 404", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const s = await user("제삼자");
  const id = await create(a.key);
  expect((await call("POST", `/api/thanks/${id}/lock`, a.key)).status).toBe(403);
  expect((await call("POST", `/api/thanks/${id}/lock`)).status).toBe(401);
  expect((await call("POST", `/api/thanks/${id}/lock`, r.key)).status).toBe(200);
  expect((await call("POST", `/api/thanks/${id}/lock`, s.key)).status).toBe(409);
  expect((await call("POST", `/api/thanks/${id}/lock`, r.key)).status).toBe(409);
  expect((await call("POST", `/api/thanks/${id}/lock`, a.key)).status).toBe(403);
  expect((await call("POST", `/api/thanks/nope/lock`, r.key)).status).toBe(404);
});

it("blocked viewer gets 404 on lock", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const id = await create(a.key);
  await env.DB.prepare("INSERT INTO blocks(blocker_id, blocked_id) VALUES(?,?)").bind(r.id, a.id).run();
  expect((await call("POST", `/api/thanks/${id}/lock`, r.key)).status).toBe(404);
  await env.DB.prepare("DELETE FROM blocks").run();
});

it("wall excludes hidden and unlocked; has cache header", async () => {
  await env.DB.prepare("DELETE FROM thanks").run();
  const a = await user("작성자");
  const r = await user("받는이");
  const h = await create(a.key);
  const u = await create(a.key);
  await call("POST", `/api/thanks/${h}/lock`, r.key);
  await env.DB.prepare("UPDATE thanks SET hidden=1 WHERE id=?").bind(h).run();
  const res = await call("GET", "/api/wall");
  expect(res.headers.get("Cache-Control")).toBe("public, max-age=30");
  const wall = (await res.json()) as any;
  expect(wall.locks).toEqual([]);
  expect(wall.next).toBeNull();
  expect(u).toBeTruthy();
});

it("wall pagination: 250 locks → first page 200, next = 200th lockedAt", async () => {
  await env.DB.prepare("DELETE FROM thanks").run();
  const a = await user("작성자");
  const stmts = [];
  for (let i = 0; i < 250; i++) {
    stmts.push(
      env.DB.prepare(
        "INSERT INTO thanks(id, author_id, recipient_nick, recipient_id, content, is_public, state, hidden, created_at, locked_at) VALUES(?,?,?,?,?,1,'locked',0,?,?)",
      ).bind(`w${i}`, a.id, "영희", a.id, "고마워", 1000 + i, 1000 + i),
    );
  }
  await env.DB.batch(stmts);
  const p1 = (await (await call("GET", "/api/wall")).json()) as any;
  expect(p1.locks).toHaveLength(200);
  expect(p1.locks[0].lockedAt).toBe(1249);
  expect(p1.next).toBe(p1.locks[199].lockedAt);
  expect(p1.next).toBe(1050);
  const p2 = (await (await call("GET", `/api/wall?before=${p1.next}`)).json()) as any;
  expect(p2.locks).toHaveLength(50);
  expect(p2.next).toBeNull();
  const small = (await (await call("GET", "/api/wall?limit=5")).json()) as any;
  expect(small.locks).toHaveLength(5);
  expect(((await (await call("GET", "/api/wall?limit=9999")).json()) as any).locks).toHaveLength(200);
  expect(((await (await call("GET", "/api/wall?limit=0")).json()) as any).locks).toHaveLength(1);
});
