import { env } from "cloudflare:test";
import { it, expect } from "vitest";
import { call, user } from "./helpers";

const write = (key: string, recipientNick = "철수", content = "약속에 늦었다", condition = "밥 사기") =>
  call("POST", "/api/grudges", key, { recipientNick, content, condition });
const create = async (key: string, nick?: string) => ((await (await write(key, nick)).json()) as any).grudge.id as string;

it("full happy path: create → open(delivered) → accept(promised) → resolve(resolved)", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const res = await write(a.key);
  expect(res.status).toBe(201);
  const body = (await res.json()) as any;
  expect(body.link).toBe(`/g/${body.grudge.id}`);
  expect(body.grudge.state).toBe("written");
  expect(body.grudge.author_id).toBeUndefined();
  expect(body.grudge.authorNick).toBe("작성자");
  const id = body.grudge.id;

  const view = (await (await call("GET", `/api/grudges/${id}`, r.key)).json()) as any;
  expect(view.role).toBe("recipient");
  expect(view.grudge.state).toBe("delivered");

  const acc = await call("POST", `/api/grudges/${id}/accept`, r.key);
  expect(acc.status).toBe(200);
  expect(((await acc.json()) as any).grudge.state).toBe("promised");

  const done = await call("POST", `/api/grudges/${id}/resolve`, a.key);
  expect(done.status).toBe(200);
  expect(((await done.json()) as any).grudge.state).toBe("resolved");
});

it("author opening own link stays written; anon does not mark delivered", async () => {
  const a = await user("작성자");
  const id = await create(a.key);
  const v = (await (await call("GET", `/api/grudges/${id}`, a.key)).json()) as any;
  expect(v.role).toBe("author");
  expect(v.grudge.state).toBe("written");
  const anon = (await (await call("GET", `/api/grudges/${id}`)).json()) as any;
  expect(anon.role).toBe("anon");
  expect(anon.grudge.state).toBe("written");
  expect((await call("POST", `/api/grudges/${id}/accept`, a.key)).status).toBe(403);
  expect((await call("POST", `/api/grudges/${id}/accept`)).status).toBe(401);
});

it("first accepter is bound; third user gets role stranger and 403 on accept", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const s = await user("제삼자");
  const id = await create(a.key);
  expect((await call("POST", `/api/grudges/${id}/accept`, r.key)).status).toBe(200);
  const v = (await (await call("GET", `/api/grudges/${id}`, s.key)).json()) as any;
  expect(v.role).toBe("stranger");
  expect(v.grudge.state).toBe("promised");
  expect((await call("POST", `/api/grudges/${id}/accept`, s.key)).status).toBe(403);
  expect((await call("POST", `/api/grudges/${id}/decline`, s.key)).status).toBe(403);
});

it("accepted grudge shows in recipient ledger.owed", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const id = await create(a.key);
  await call("POST", `/api/grudges/${id}/accept`, r.key);
  const l = (await (await call("GET", "/api/ledger", r.key)).json()) as any;
  expect(l.owed.map((g: any) => g.id)).toEqual([id]);
  const la = (await (await call("GET", "/api/ledger", a.key)).json()) as any;
  expect(la.written.map((g: any) => g.id)).toEqual([id]);
  expect(la.thanksSent).toEqual([]);
  expect(la.thanksReceived).toEqual([]);
});

it("decline sets declined and author ledger shows it", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const id = await create(a.key);
  const res = await call("POST", `/api/grudges/${id}/decline`, r.key);
  expect(((await res.json()) as any).grudge.state).toBe("declined");
  const la = (await (await call("GET", "/api/ledger", a.key)).json()) as any;
  expect(la.written[0].state).toBe("declined");
});

it("21st write in a day → 429 daily_limit", async () => {
  const a = await user("작성자");
  for (let i = 0; i < 20; i++) expect((await write(a.key, `n${i}`)).status).toBe(201);
  const res = await write(a.key, "n99");
  expect(res.status).toBe(429);
  expect(((await res.json()) as any).reason).toBe("daily_limit");
});

it("6th unresolved grudge to same recipientNick → 429 per_recipient_limit", async () => {
  const a = await user("작성자");
  for (let i = 0; i < 5; i++) expect((await write(a.key, "영희")).status).toBe(201);
  const res = await write(a.key, "영희");
  expect(res.status).toBe(429);
  expect(((await res.json()) as any).reason).toBe("per_recipient_limit");
  expect((await write(a.key, "다른이")).status).toBe(201);
});

it("content with banned word → 400 banned", async () => {
  const a = await user("작성자");
  const res = await write(a.key, "철수", "씨발 진짜");
  expect(res.status).toBe(400);
  expect(((await res.json()) as any).reason).toBe("banned");
});

it("concurrent resolve twice → one 200, one 409", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const id = await create(a.key);
  await call("POST", `/api/grudges/${id}/accept`, r.key);
  const rs = await Promise.all([call("POST", `/api/grudges/${id}/resolve`, a.key), call("POST", `/api/grudges/${id}/resolve`, a.key)]);
  expect(rs.map((x) => x.status).sort()).toEqual([200, 409]);
});

it("delete by non-author → 403; by author → 204 then 404", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const id = await create(a.key);
  expect((await call("DELETE", `/api/grudges/${id}`, r.key)).status).toBe(403);
  expect((await call("DELETE", `/api/grudges/${id}`, a.key)).status).toBe(204);
  expect((await call("GET", `/api/grudges/${id}`, a.key)).status).toBe(404);
});

it("hidden and blocked-author grudges are 404 on GET", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const id = await create(a.key);
  await env.DB.prepare("INSERT INTO blocks(blocker_id, blocked_id) VALUES(?,?)").bind(r.id, a.id).run();
  expect((await call("GET", `/api/grudges/${id}`, r.key)).status).toBe(404);
  await env.DB.prepare("DELETE FROM blocks").run();
  await env.DB.prepare("UPDATE grudges SET hidden = 1 WHERE id = ?").bind(id).run();
  expect((await call("GET", `/api/grudges/${id}`, a.key)).status).toBe(404);
});

it("ledger excludes burned and includes thanks views", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const id = await create(a.key);
  await env.DB.prepare("UPDATE grudges SET state='burned', burned_at=1 WHERE id=?").bind(id).run();
  await env.DB.prepare(
    "INSERT INTO thanks(id, author_id, recipient_nick, recipient_id, content, is_public, state, hidden, created_at) VALUES('t1',?,?,?,'고마워',0,'sent',0,?)",
  ).bind(a.id, "받는이", r.id, Date.now()).run();
  const la = (await (await call("GET", "/api/ledger", a.key)).json()) as any;
  expect(la.written).toEqual([]);
  expect(la.thanksSent[0].authorNick).toBe("작성자");
  expect(la.thanksSent[0].author_id).toBeUndefined();
  const lr = (await (await call("GET", "/api/ledger", r.key)).json()) as any;
  expect(lr.thanksReceived.map((t: any) => t.id)).toEqual(["t1"]);
});

it("repeat GETs by recipient do not rewrite updated_at", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const id = await create(a.key);
  await call("GET", `/api/grudges/${id}`, r.key);
  const t1 = (await env.DB.prepare("SELECT updated_at FROM grudges WHERE id=?").bind(id).first<any>()).updated_at;
  await new Promise((res) => setTimeout(res, 5));
  await call("GET", `/api/grudges/${id}`, r.key);
  await call("GET", `/api/grudges/${id}`, r.key);
  const t2 = (await env.DB.prepare("SELECT updated_at FROM grudges WHERE id=?").bind(id).first<any>()).updated_at;
  expect(t2).toBe(t1);
});

it("mutation routes 404 when actor blocked the author", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const id = await create(a.key);
  await env.DB.prepare("INSERT INTO blocks(blocker_id, blocked_id) VALUES(?,?)").bind(r.id, a.id).run();
  for (const p of ["accept", "decline", "resolve"]) expect((await call("POST", `/api/grudges/${id}/${p}`, r.key)).status).toBe(404);
  expect((await call("DELETE", `/api/grudges/${id}`, r.key)).status).toBe(404);
});

it("ledger.owed includes resolved; written/owed exclude hidden", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const id = await create(a.key);
  const id2 = await create(a.key, "다른이");
  await call("POST", `/api/grudges/${id}/accept`, r.key);
  await call("POST", `/api/grudges/${id}/resolve`, a.key);
  await call("POST", `/api/grudges/${id2}/accept`, r.key);
  let lr = (await (await call("GET", "/api/ledger", r.key)).json()) as any;
  expect(lr.owed.map((g: any) => g.state).sort()).toEqual(["promised", "resolved"]);
  await env.DB.prepare("UPDATE grudges SET hidden=1 WHERE id=?").bind(id).run();
  lr = (await (await call("GET", "/api/ledger", r.key)).json()) as any;
  expect(lr.owed.map((g: any) => g.id)).toEqual([id2]);
  const la = (await (await call("GET", "/api/ledger", a.key)).json()) as any;
  expect(la.written.map((g: any) => g.id)).toEqual([id2]);
});

it("burned grudge: GET /api/grudges/:id → 404 for everyone", async () => {
  const a = await user("작성자");
  const id = await create(a.key);
  await env.DB.prepare("UPDATE grudges SET state='burned', burned_at=? WHERE id=?").bind(Date.now(), id).run();
  expect((await call("GET", `/api/grudges/${id}`, a.key)).status).toBe(404);
  expect((await call("GET", `/api/grudges/${id}`)).status).toBe(404);
});

it("hidden grudge: transitions → 404 (accept, resolve, delete)", async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const id = await create(a.key);
  await env.DB.prepare("UPDATE grudges SET hidden=1 WHERE id=?").bind(id).run();
  expect((await call("POST", `/api/grudges/${id}/accept`, r.key)).status).toBe(404);
  expect((await call("POST", `/api/grudges/${id}/decline`, r.key)).status).toBe(404);
  expect((await call("DELETE", `/api/grudges/${id}`, a.key)).status).toBe(404);
  const st = await env.DB.prepare("SELECT state FROM grudges WHERE id=?").bind(id).first<{ state: string }>();
  expect(st!.state).toBe("written");
});

it("ledger owed/thanksReceived exclude items whose author the viewer blocked", async () => {
  const a = await user("작성자");
  const b = await user("다른이");
  const r = await user("받는이");
  for (const k of [a.key, b.key]) {
    const id = await create(k);
    expect((await call("POST", `/api/grudges/${id}/accept`, r.key)).status).toBe(200);
    const t = ((await (await call("POST", "/api/thanks", k, { recipientNick: "철수", content: "고마워" })).json()) as any).thanks.id;
    expect((await call("POST", `/api/thanks/${t}/lock`, r.key)).status).toBe(200);
  }
  await env.DB.prepare("INSERT INTO blocks(blocker_id, blocked_id) VALUES(?,?)").bind(r.id, a.id).run();
  const l = (await (await call("GET", "/api/ledger", r.key)).json()) as any;
  expect(l.owed.map((g: any) => g.authorNick)).toEqual(["다른이"]);
  expect(l.thanksReceived.map((t: any) => t.authorNick)).toEqual(["다른이"]);
});
