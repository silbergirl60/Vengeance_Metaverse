import { SELF, env, evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { it, expect, vi } from "vitest";
import { signTicket } from "../src/worker/campfire/ticket";
import { ROOM_CAPACITY } from "../src/shared/limits";
import type { ServerMsg } from "../src/shared/protocol";
import type { Lobby } from "../src/worker/campfire/lobby";
import type { CampfireRoom } from "../src/worker/campfire/room";

interface Client {
  ws: WebSocket;
  msgs: ServerMsg[];
  closed: { code: number; reason: string } | null;
  send: (m: unknown) => void;
  of: <T extends ServerMsg["t"]>(t: T) => Extract<ServerMsg, { t: T }>[];
}

const ticket = (room: string, uid: string, nick = uid, exp = Math.floor(Date.now() / 1000) + 60) =>
  signTicket(env.TICKET_SECRET, { uid, nick, species: "bird", color: "dahong", room, exp });

async function upgrade(room: string, t: string): Promise<Response> {
  return SELF.fetch(`https://example.com/ws/campfire/${room}?t=${encodeURIComponent(t)}`, { headers: { Upgrade: "websocket" } });
}

async function connect(room: string, uid: string, nick = uid): Promise<Client> {
  const res = await upgrade(room, await ticket(room, uid, nick));
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  const c: Client = {
    ws,
    msgs: [],
    closed: null,
    send: (m) => ws.send(typeof m === "string" ? m : JSON.stringify(m)),
    of: (t) => c.msgs.filter((m) => m.t === t) as any,
  };
  ws.addEventListener("message", (e) => {
    if (e.data !== "pong") c.msgs.push(JSON.parse(e.data as string));
  });
  ws.addEventListener("close", (e) => {
    c.closed = { code: e.code, reason: e.reason };
  });
  ws.accept();
  return c;
}

const ready = (c: Client) => vi.waitFor(() => expect(c.of("init").length).toBe(1));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const roomStub = (room: string) => env.ROOM.get(env.ROOM.idFromName(room)) as unknown as DurableObjectStub<CampfireRoom>;

it("two clients: B receives join(A), then st containing A position after mv", async () => {
  const b = await connect("p-101", "ub", "비");
  await ready(b);
  const a = await connect("p-101", "ua", "에이");
  await ready(a);
  const you = a.of("init")[0].you;
  const init = a.of("init")[0];
  expect(init.peers.map((p) => p.nick).sort()).toEqual(["비", "에이"].sort());
  const self = init.peers.find((p) => p.id === init.you)!;
  expect(self).toMatchObject({ nick: "에이", species: "bird", color: "dahong" });
  expect(self.x).toBeGreaterThanOrEqual(0);
  expect(self.x).toBeLessThanOrEqual(640);
  expect(self.y).toBeGreaterThanOrEqual(0);
  expect(self.y).toBeLessThanOrEqual(360);
  await vi.waitFor(() => expect(b.of("join").map((j) => j.p)).toMatchObject([{ id: you, nick: "에이", species: "bird", color: "dahong" }]));
  a.send({ t: "mv", x: 100, y: 50 });
  await vi.waitFor(() => expect(b.of("st").flatMap((s) => s.ps)).toContainEqual([you, 100, 50]), { timeout: 300 });
});

it("st batches only changed positions", async () => {
  const a = await connect("p-108", "ua");
  const b = await connect("p-108", "ub");
  await ready(a);
  await ready(b);
  a.send({ t: "mv", x: 1, y: 1 });
  a.send({ t: "mv", x: 2, y: 2 });
  await vi.waitFor(() => expect(b.of("st").length).toBeGreaterThan(0));
  await sleep(250);
  const ids = b.of("st").flatMap((s) => s.ps.map((p) => p[0]));
  expect(new Set(ids)).toEqual(new Set([a.of("init")[0].you]));
  expect(b.of("st").at(-1)!.ps).toEqual([[a.of("init")[0].you, 2, 2]]);
});

it("41st client receives full and is closed", async () => {
  const cs: Client[] = [];
  for (let i = 0; i < ROOM_CAPACITY; i++) cs.push(await connect("p-102", `u${i}`));
  await Promise.all(cs.map(ready));
  const last = await connect("p-102", "late");
  await vi.waitFor(() => expect(last.of("full").length).toBe(1));
  await vi.waitFor(() => expect(last.closed).not.toBeNull());
  expect(last.of("init")).toEqual([]);
  await sleep(50);
  expect(cs[0].of("join").length).toBe(ROOM_CAPACITY - 1);
});

it("close of A → B receives leave(A)", async () => {
  const a = await connect("p-103", "ua");
  const b = await connect("p-103", "ub");
  await ready(a);
  await ready(b);
  const id = a.of("init")[0].you;
  a.ws.close(1000, "bye");
  await vi.waitFor(() => expect(b.of("leave")).toEqual([{ t: "leave", id }]));
});

it("close after hibernation wake still broadcasts leave and mv still ticks", async () => {
  const a = await connect("p-109", "ua");
  const b = await connect("p-109", "ub");
  await ready(a);
  await ready(b);
  const aid = a.of("init")[0].you;
  const bid = b.of("init")[0].you;
  b.send({ t: "mv", x: 7, y: 8 });
  await vi.waitFor(() => expect(a.of("st").length).toBe(1));
  await evictDurableObject(roomStub("p-109"));
  b.send({ t: "mv", x: 9, y: 10 });
  await vi.waitFor(() => expect(a.of("st").flatMap((s) => s.ps)).toContainEqual([bid, 9, 10]));
  const c = await connect("p-109", "uc");
  await ready(c);
  const cInit = c.of("init")[0];
  expect(cInit.peers.map((p) => p.id).sort()).toEqual([aid, bid, cInit.you].sort());
  expect(cInit.peers.find((p) => p.id === bid)).toMatchObject({ x: 9, y: 10 });
  a.ws.close(1000, "bye");
  await vi.waitFor(() => expect(b.of("leave")).toEqual([{ t: "leave", id: aid }]));
});

it("reconnect with same uid closes old socket, peers see one A", async () => {
  const b = await connect("p-104", "ub");
  await ready(b);
  const a1 = await connect("p-104", "ua");
  await ready(a1);
  const old = a1.of("init")[0].you;
  const a2 = await connect("p-104", "ua");
  await ready(a2);
  const fresh = a2.of("init")[0].you;
  await vi.waitFor(() => expect(a1.closed).not.toBeNull());
  await sleep(100);
  // B: join(old), leave(old), join(new) — and no later leave removing the new A
  const seen = new Set<string>();
  for (const m of b.msgs) {
    if (m.t === "join") seen.add(m.p.id);
    if (m.t === "leave") seen.delete(m.id);
  }
  expect([...seen]).toEqual([fresh]);
  expect(b.of("leave")).toEqual([{ t: "leave", id: old }]);
  expect(a2.of("init")[0].peers.map((p) => p.id).sort()).toEqual([b.of("init")[0].you, fresh].sort());
  // a fresh joiner sees exactly B and one A
  const c = await connect("p-104", "uc");
  await ready(c);
  expect(c.of("init")[0].peers.map((p) => p.id).sort()).toEqual([b.of("init")[0].you, fresh, c.of("init")[0].you].sort());
});

it("unknown message type {t:\"chat\"} is ignored, nothing broadcast", async () => {
  const a = await connect("p-105", "ua");
  const b = await connect("p-105", "ub");
  await ready(a);
  await ready(b);
  const before = b.msgs.length;
  a.send({ t: "chat", text: "안녕" });
  a.send("not json{");
  a.send({ t: "emo", e: "kiss" });
  a.send({ t: "mv", x: "1", y: 2 });
  a.send({ t: "mv", x: NaN });
  await sleep(250);
  expect(b.msgs.length).toBe(before);
  a.send({ t: "emo", e: "fire" });
  await vi.waitFor(() => expect(b.of("emo")).toEqual([{ t: "emo", id: a.of("init")[0].you, e: "fire" }]));
});

it("emo beyond 2/s is dropped", async () => {
  const a = await connect("p-110", "ua");
  const b = await connect("p-110", "ub");
  await ready(a);
  await ready(b);
  for (let i = 0; i < 5; i++) a.send({ t: "emo", e: "cry" });
  await sleep(200);
  expect(b.of("emo").length).toBe(2);
});

it("mv out of bounds is clamped to 640x360", async () => {
  const a = await connect("p-106", "ua");
  const b = await connect("p-106", "ub");
  await ready(a);
  await ready(b);
  const id = a.of("init")[0].you;
  a.send({ t: "mv", x: 9999, y: -5 });
  await vi.waitFor(() => expect(b.of("st").flatMap((s) => s.ps)).toContainEqual([id, 640, 0]));
  a.send({ t: "mv", x: -1, y: 1e9 });
  await vi.waitFor(() => expect(b.of("st").flatMap((s) => s.ps)).toContainEqual([id, 0, 360]));
});

it("bad ticket, wrong room ticket, or bad room name are rejected", async () => {
  expect((await upgrade("p-107", "garbage")).status).toBe(401);
  expect((await upgrade("p-107", await ticket("p-1", "ua"))).status).toBe(401);
  expect((await upgrade("p-107", await ticket("p-107", "ua", "x", 1))).status).toBe(401);
  expect((await upgrade("x-1", await ticket("x-1", "ua"))).status).toBe(404);
  expect((await SELF.fetch("https://example.com/ws/campfire/p-107")).status).toBe(426);
});

it("public room reports its count to the Lobby (final value delivered)", async () => {
  const lobby = env.LOBBY.get(env.LOBBY.idFromName("lobby")) as unknown as DurableObjectStub<Lobby>;
  const count = () => runInDurableObject(lobby, (_i, s) => s.storage.get<{ count: number; at: number }>("p-111")).then((e) => e?.count);
  const cs: Client[] = [];
  for (const u of ["u1", "u2", "u3"]) cs.push(await connect("p-111", u));
  await Promise.all(cs.map(ready));
  await vi.waitFor(() => expect(count()).resolves.toBe(3), { timeout: 2000 });
  cs[0].ws.close(1000);
  cs[1].ws.close(1000);
  await vi.waitFor(() => expect(count()).resolves.toBe(1), { timeout: 2000 });
});

it("announceBurn raises fire (max 10, -1 per minute) and broadcasts burned", async () => {
  const a = await connect("p-112", "ua");
  await ready(a);
  expect(a.of("init")[0].fire).toBe(0);
  const stub = roomStub("p-112");
  await stub.announceBurn({ text: "늦었다", cond: "밥 사기", nick: "작성자" });
  await vi.waitFor(() => expect(a.of("burned")).toEqual([{ t: "burned", fire: 1, text: "늦었다", cond: "밥 사기", nick: "작성자" }]));
  for (let i = 0; i < 12; i++) await stub.announceBurn(null);
  await vi.waitFor(() => expect(a.of("burned").length).toBe(13));
  expect(a.of("burned").at(-1)).toEqual({ t: "burned", fire: 10, text: null, cond: null, nick: null });
  // age the fire by 3.5 minutes
  await runInDurableObject(stub, async (_i, s) => {
    const f = (await s.storage.get<{ level: number; updatedAt: number }>("fire"))!;
    await s.storage.put("fire", { level: f.level, updatedAt: f.updatedAt - 210_000 });
  });
  const c = await connect("p-112", "uc");
  await ready(c);
  expect(c.of("init")[0].fire).toBe(7);
});

it("unauthenticated upgrade (route or direct to DO) returns 401 and writes no storage", async () => {
  expect((await SELF.fetch("https://example.com/ws/campfire/p-120", { headers: { Upgrade: "websocket" } })).status).toBe(401);
  expect((await upgrade("p-120", "garbage")).status).toBe(401);
  expect((await upgrade("p-120", await ticket("p-121", "ua"))).status).toBe(401);
  const stub = roomStub("p-120");
  // bypass the route: the DO itself must also verify before storing its name
  const direct = await stub.fetch("https://example.com/ws/campfire/p-120?t=garbage", { headers: { Upgrade: "websocket" } });
  expect(direct.status).toBe(401);
  const wrong = await stub.fetch(`https://example.com/ws/campfire/p-120?t=${encodeURIComponent(await ticket("p-121", "ua"))}`, {
    headers: { Upgrade: "websocket" },
  });
  expect(wrong.status).toBe(401);
  await runInDurableObject(stub, async (_i, s) => {
    expect(await s.storage.get("name")).toBeUndefined();
  });
});

it("ping gets a pong auto-response", async () => {
  const a = await connect("p-122", "ua");
  await ready(a);
  const raw: string[] = [];
  a.ws.addEventListener("message", (e) => raw.push(e.data as string));
  a.ws.send("ping");
  await vi.waitFor(() => expect(raw).toContain("pong"));
});

it("alarm sweep drops a silent socket (> 60s) and broadcasts leave; live ones stay", async () => {
  const a = await connect("p-123", "ua");
  const b = await connect("p-123", "ub");
  await ready(a);
  await ready(b);
  const aid = a.of("init")[0].you;
  const stub = roomStub("p-123");
  // age A's last sign of life past the 60s threshold
  await runInDurableObject(stub, async (_i, s) => {
    for (const ws of s.getWebSockets()) {
      const at = ws.deserializeAttachment() as { uid: string; seen?: number };
      if (at.uid === "ua") ws.serializeAttachment({ ...at, seen: Date.now() - 61_000 });
    }
    expect(await s.storage.getAlarm()).not.toBeNull(); // sweep scheduled while sockets are live
  });
  expect(await runDurableObjectAlarm(stub)).toBe(true);
  await vi.waitFor(() => expect(b.of("leave")).toEqual([{ t: "leave", id: aid }]));
  await vi.waitFor(() => expect(a.closed).not.toBeNull());
  expect(b.closed).toBeNull();
  await runInDurableObject(stub, async (_i, s) => {
    const alarm = await s.storage.getAlarm();
    expect(alarm).not.toBeNull(); // B still live → next sweep pending
    expect(alarm! - Date.now()).toBeLessThanOrEqual(30_000);
  });
});
