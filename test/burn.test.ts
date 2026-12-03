import { SELF, env } from "cloudflare:test";
import { it, expect, vi } from "vitest";
import { call, user } from "./helpers";
import { signTicket } from "../src/worker/campfire/ticket";
import type { ServerMsg } from "../src/shared/protocol";

async function listen(room: string) {
  const t = await signTicket(env.TICKET_SECRET, { uid: "watcher-" + room, nick: "구경꾼", species: "mouse", color: "jjok", room, exp: Math.floor(Date.now() / 1000) + 60 });
  const res = await SELF.fetch(`https://example.com/ws/campfire/${room}?t=${encodeURIComponent(t)}`, { headers: { Upgrade: "websocket" } });
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  const msgs: ServerMsg[] = [];
  ws.addEventListener("message", (e) => msgs.push(JSON.parse(e.data as string)));
  ws.accept();
  await vi.waitFor(() => expect(msgs.some((m) => m.t === "init")).toBe(true));
  return { ws, burned: () => msgs.filter((m) => m.t === "burned") };
}

async function grudge(state: "promised" | "resolved", content = "약속에 늦었다", condition = "밥 사기") {
  const a = await user("작성자");
  const r = await user("받는이");
  const g = (await (await call("POST", "/api/grudges", a.key, { recipientNick: "철수", content, condition })).json()) as any;
  const id = g.grudge.id as string;
  expect((await call("POST", `/api/grudges/${id}/accept`, r.key)).status).toBe(200);
  if (state === "resolved") expect((await call("POST", `/api/grudges/${id}/resolve`, a.key)).status).toBe(200);
  return { a, r, id };
}

const burn = (key: string, id: string, body: unknown) => call("POST", `/api/grudges/${id}/burn`, key, body);
const row = (id: string) => env.DB.prepare("SELECT state, burn_public, burned_at FROM grudges WHERE id = ?").bind(id).first<any>();

it("burn: resolved grudge → 200, room receives burned with text when public", async () => {
  const { a, id } = await grudge("resolved");
  const l = await listen("p-201");
  const res = await burn(a.key, id, { public: true, room: "p-201" });
  expect(res.status).toBe(200);
  expect(((await res.json()) as any).grudge.state).toBe("burned");
  const r = await row(id);
  expect(r.state).toBe("burned");
  expect(r.burn_public).toBe(1);
  expect(typeof r.burned_at).toBe("number");
  await vi.waitFor(() => expect(l.burned()).toEqual([{ t: "burned", fire: 1, text: "약속에 늦었다", cond: "밥 사기", nick: "작성자" }]));
});

it("burn private → burned with text null", async () => {
  const { a, id } = await grudge("resolved");
  const l = await listen(`g-${id}`);
  expect((await burn(a.key, id, { public: false, room: `g-${id}` })).status).toBe(200);
  expect((await row(id)).burn_public).toBe(0);
  await vi.waitFor(() => expect(l.burned()).toEqual([{ t: "burned", fire: 1, text: null, cond: null, nick: null }]));
});

it("public burn with banned word in text is announced as null", async () => {
  const { a, id } = await grudge("resolved");
  // bypass write-time filtering to simulate a word added to the list later
  await env.DB.prepare("UPDATE grudges SET content = ? WHERE id = ?").bind("연락처 010-1234-5678", id).run();
  const l = await listen("p-202");
  expect((await burn(a.key, id, { public: true, room: "p-202" })).status).toBe(200);
  await vi.waitFor(() => expect(l.burned()).toEqual([{ t: "burned", fire: 1, text: null, cond: null, nick: null }]));
});

it("double burn concurrently → one 200, one 409, room receives exactly one burned", async () => {
  const { a, id } = await grudge("resolved");
  const l = await listen("p-203");
  const rs = await Promise.all([burn(a.key, id, { public: true, room: "p-203" }), burn(a.key, id, { public: true, room: "p-203" })]);
  expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
  await vi.waitFor(() => expect(l.burned().length).toBe(1));
  await new Promise((r) => setTimeout(r, 300));
  expect(l.burned().length).toBe(1);
});

it("burn of promised grudge → 409", async () => {
  const { a, id } = await grudge("promised");
  expect((await burn(a.key, id, { public: true, room: "p-0" })).status).toBe(409);
  expect((await row(id)).state).toBe("promised");
});

it("burn validation: recipient 403, bad body/room 400, other grudge's g-room 400", async () => {
  const { a, r, id } = await grudge("resolved");
  expect((await burn(r.key, id, { public: true, room: "p-0" })).status).toBe(403);
  expect((await burn(a.key, id, { public: "yes", room: "p-0" })).status).toBe(400);
  expect((await burn(a.key, id, { public: true })).status).toBe(400);
  expect((await burn(a.key, id, { public: true, room: "p-007" })).status).toBe(400);
  expect((await burn(a.key, id, { public: true, room: "g-someoneelse" })).status).toBe(400);
  expect((await burn(a.key, id, { public: true, room: "x" })).status).toBe(400);
  expect((await burn(a.key, "nope", { public: true, room: "p-0" })).status).toBe(404);
  expect((await row(id)).state).toBe("resolved");
});

it("burn into a room nobody has joined (p-9999) still returns 200", async () => {
  const { a, id } = await grudge("resolved");
  expect((await burn(a.key, id, { public: false, room: "p-9999" })).status).toBe(200);
});

it("hidden resolved grudge: burn → 404 and nothing is announced", async () => {
  const { a, id } = await grudge("resolved", "숨겨진 원한");
  const l = await listen("p-206");
  await env.DB.prepare("UPDATE grudges SET hidden=1 WHERE id=?").bind(id).run();
  expect((await burn(a.key, id, { public: true, room: "p-206" })).status).toBe(404);
  await new Promise((r) => setTimeout(r, 100));
  expect(l.burned()).toEqual([]);
  expect((await row(id)).state).toBe("resolved");
});
