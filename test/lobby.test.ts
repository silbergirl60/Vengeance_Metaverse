import { env, runInDurableObject } from "cloudflare:test";
import { it, expect } from "vitest";
import { call, user } from "./helpers";
import { signTicket, verifyTicket } from "../src/worker/campfire/ticket";
import { ROOM_CAPACITY } from "../src/shared/limits";
import type { Lobby } from "../src/worker/campfire/lobby";

const lobby = () => env.LOBBY.get(env.LOBBY.idFromName("lobby")) as unknown as DurableObjectStub<Lobby>;
const payload = (exp: number) => ({ uid: "u1", nick: "토끼", species: "bird" as const, color: "dahong" as const, room: "p-0", exp });

it("assign returns p-0, then p-1 after p-0 reports 40", async () => {
  const l = lobby();
  await l.report("p-0", 0);
  expect(await l.assign()).toBe("p-0");
  await l.report("p-0", ROOM_CAPACITY);
  expect(await l.assign()).toBe("p-1");
});

it("assign returns p-0 again after p-0 reports 39", async () => {
  const l = lobby();
  await l.report("p-0", ROOM_CAPACITY);
  await l.report("p-0", ROOM_CAPACITY - 1);
  expect(await l.assign()).toBe("p-0");
  await l.report("g-abc", 5); // ignored
  await runInDurableObject(l, async (_i, state) => {
    expect([...(await state.storage.list({ prefix: "g-" })).keys()]).toEqual([]);
  });
  expect(await l.assign()).toBe("p-0");
});

const resolved = async () => {
  const a = await user("작성자");
  const r = await user("받는이");
  const s = await user("제삼자");
  const g = (await (await call("POST", "/api/grudges", a.key, { recipientNick: "철수", content: "늦었다", condition: "밥 사기" })).json()) as any;
  const id = g.grudge.id as string;
  await call("POST", `/api/grudges/${id}/accept`, r.key);
  return { a, r, s, id };
};

it("g-room join allowed for author and bound recipient of resolved grudge only", async () => {
  const { a, r, s, id } = await resolved();
  expect((await call("POST", "/api/campfire/join", a.key, { room: `g-${id}` })).status).toBe(403); // promised
  await call("POST", `/api/grudges/${id}/resolve`, a.key);
  for (const u of [a, r]) {
    const res = await call("POST", "/api/campfire/join", u.key, { room: `g-${id}` });
    expect(res.status).toBe(200);
    const b = (await res.json()) as any;
    expect(b.room).toBe(`g-${id}`);
    expect(b.wsUrl).toBe(`/ws/campfire/g-${id}?t=${encodeURIComponent(b.ticket)}`);
    expect((await verifyTicket(env.TICKET_SECRET, b.ticket))?.room).toBe(`g-${id}`);
  }
  expect((await call("POST", "/api/campfire/join", s.key, { room: `g-${id}` })).status).toBe(403);
  expect((await call("POST", "/api/campfire/join", a.key, { room: "g-nope" })).status).toBe(404);
  expect((await call("POST", "/api/campfire/join", a.key, { room: "x-1" })).status).toBe(400);
  expect((await call("POST", "/api/campfire/join", undefined, {})).status).toBe(401);
});

it("join without room assigns a public room", async () => {
  const u = await user("나그네");
  const b = (await (await call("POST", "/api/campfire/join", u.key, {})).json()) as any;
  expect(b.room).toMatch(/^p-\d+$/);
  expect(b.wsUrl.startsWith(`/ws/campfire/${b.room}?t=`)).toBe(true);
  expect((await call("POST", "/api/campfire/join", u.key, { room: "p-3" })).status).toBe(200);
  expect((await call("POST", "/api/campfire/join", u.key, { room: "p-99999" })).status).toBe(400);
  expect((await call("POST", "/api/campfire/join", u.key, { room: "p-007" })).status).toBe(400);
  expect((await call("POST", "/api/campfire/join", u.key, { room: "p-00" })).status).toBe(400);
  expect((await call("POST", "/api/campfire/join", u.key, { room: "p-12" })).status).toBe(200);
});

it("burned grudge: author and bound recipient may join; hidden or blocked-author is 404", async () => {
  const { a, r, s, id } = await resolved();
  await call("POST", `/api/grudges/${id}/resolve`, a.key);
  await env.DB.prepare("UPDATE grudges SET state='burned', burned_at=1 WHERE id=?").bind(id).run();
  for (const u of [a, r]) expect((await call("POST", "/api/campfire/join", u.key, { room: `g-${id}` })).status).toBe(200);
  expect((await call("POST", "/api/campfire/join", s.key, { room: `g-${id}` })).status).toBe(403);

  await env.DB.prepare("INSERT INTO blocks(blocker_id, blocked_id) VALUES(?,?)").bind(r.id, a.id).run();
  expect((await call("POST", "/api/campfire/join", r.key, { room: `g-${id}` })).status).toBe(404);
  expect((await call("POST", "/api/campfire/join", a.key, { room: `g-${id}` })).status).toBe(200);
  await env.DB.prepare("DELETE FROM blocks").run();

  await env.DB.prepare("UPDATE grudges SET hidden=1 WHERE id=?").bind(id).run();
  for (const u of [a, r]) expect((await call("POST", "/api/campfire/join", u.key, { room: `g-${id}` })).status).toBe(404);
});

it("ticket expires after 60s and tampered ticket fails", async () => {
  const now = 1_000_000_000_000;
  const t = await signTicket("s", payload(Math.floor(now / 1000) + 60));
  expect((await verifyTicket("s", t, now))?.uid).toBe("u1");
  expect(await verifyTicket("s", t, now + 59_000)).not.toBeNull();
  expect(await verifyTicket("s", t, now + 61_000)).toBeNull();
  expect(await verifyTicket("other", t, now)).toBeNull();
  const [p, sig] = t.split(".");
  const forged = btoa(JSON.stringify({ ...payload(Math.floor(now / 1000) + 60), uid: "evil", nick: "x" })).replace(/=+$/, "");
  expect(await verifyTicket("s", `${forged}.${sig}`, now)).toBeNull();
  expect(await verifyTicket("s", `${p}.${sig}x`, now)).toBeNull();
  expect(await verifyTicket("s", "garbage", now)).toBeNull();
});

it("assign treats counts older than 2 minutes as 0 (injectable clock)", async () => {
  const l = lobby();
  let now = 1_000_000;
  await runInDurableObject(l, (i: Lobby) => {
    i.now = () => now;
  });
  await l.report("p-0", ROOM_CAPACITY);
  expect(await l.assign()).toBe("p-1");
  now += 119_000;
  expect(await l.assign()).toBe("p-1"); // still fresh
  now += 2_000;
  expect(await l.assign()).toBe("p-0"); // stale → treated as empty
  await l.report("p-0", ROOM_CAPACITY);
  expect(await l.assign()).toBe("p-1");
  await runInDurableObject(l, async (i: Lobby, s) => {
    expect(await s.storage.get("p-0")).toEqual({ count: ROOM_CAPACITY, at: now });
    i.now = () => Date.now();
  });
});
