import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Peer, ServerMsg } from "@shared/protocol";
import { CampfireClient } from "../src/net/campfire-client";

class FakeWS {
  readyState = 0;
  sent: unknown[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  closedWith: number | null = null;
  constructor(readonly url: string) {}
  send(d: string) {
    this.sent.push(d === "ping" ? d : JSON.parse(d));
  }
  close(code = 1000) {
    this.closedWith = code;
    this.readyState = 3;
  }
  // test helpers
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  msg(m: ServerMsg) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  raw(data: string) {
    this.onmessage?.({ data });
  }
  serverClose(code: number) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

const peer = (id: string, x = 10, y = 20): Peer => ({ id, nick: id, species: "bird", color: "jjok", x, y });

function setup() {
  const sockets: FakeWS[] = [];
  let n = 0;
  const joinCampfire = vi.fn(async (room?: string) => {
    n++;
    const r = room ?? "p-0";
    return { room: r, ticket: `T${n}`, wsUrl: `/ws/campfire/${r}?t=T${n}` };
  });
  const api = { joinCampfire };
  const client = new CampfireClient({
    api,
    origin: "wss://example.test",
    wsFactory: (url) => {
      const s = new FakeWS(url);
      sockets.push(s);
      return s;
    },
  });
  return { client, sockets, joinCampfire };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

describe("CampfireClient", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("connects with a ticket from api.joinCampfire and builds the ws url", async () => {
    const { client, sockets, joinCampfire } = setup();
    client.connect("g-abc");
    await flush();
    expect(joinCampfire).toHaveBeenCalledWith("g-abc");
    expect(sockets[0]!.url).toBe("wss://example.test/ws/campfire/g-abc?t=T1");
  });

  it("move() called 50 times in 1s sends ≤ 10 mv messages", async () => {
    const { client, sockets } = setup();
    client.connect();
    await flush();
    const ws = sockets[0]!;
    ws.open();
    ws.msg({ t: "init", you: "me", peers: [peer("me")], fire: 0 });
    for (let i = 0; i < 50; i++) {
      client.move(i, i);
      await vi.advanceTimersByTimeAsync(20);
    }
    const mv = ws.sent.filter((m) => (m as { t: string }).t === "mv");
    expect(mv.length).toBeGreaterThan(0);
    expect(mv.length).toBeLessThanOrEqual(10);
    expect(mv.at(-1)).toEqual({ t: "mv", x: 49, y: 49 }); // latest position wins
  });

  it("on socket close, reconnects with fresh ticket and backoff 500ms then 1000ms", async () => {
    const { client, sockets, joinCampfire } = setup();
    client.connect();
    await flush();
    sockets[0]!.open();
    sockets[0]!.msg({ t: "init", you: "a", peers: [peer("a")], fire: 0 });
    expect(client.room).toBe("p-0");

    sockets[0]!.serverClose(1006);
    await vi.advanceTimersByTimeAsync(499);
    expect(joinCampfire).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(joinCampfire).toHaveBeenCalledTimes(2);
    expect(joinCampfire).toHaveBeenLastCalledWith("p-0"); // same room
    expect(sockets[1]!.url).toContain("t=T2"); // fresh ticket

    sockets[1]!.serverClose(1006); // failed before init → backoff grows
    await vi.advanceTimersByTimeAsync(999);
    expect(joinCampfire).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(joinCampfire).toHaveBeenCalledTimes(3);

    // a successful init resets the backoff
    sockets[2]!.open();
    sockets[2]!.msg({ t: "init", you: "b", peers: [peer("b")], fire: 0 });
    sockets[2]!.serverClose(1006);
    await vi.advanceTimersByTimeAsync(500);
    expect(joinCampfire).toHaveBeenCalledTimes(4);
  });

  it("backoff caps at 8s; a failing join also backs off", async () => {
    const { client, sockets, joinCampfire } = setup();
    joinCampfire.mockRejectedValue(Object.assign(new Error("x"), { status: 0, reason: "network" }));
    client.connect();
    await flush();
    expect(sockets).toHaveLength(0);
    const waits = [500, 1000, 2000, 4000, 8000, 8000];
    for (const [i, w] of waits.entries()) {
      await vi.advanceTimersByTimeAsync(w - 1);
      expect(joinCampfire).toHaveBeenCalledTimes(i + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(joinCampfire).toHaveBeenCalledTimes(i + 2);
    }
  });

  it("init after reconnect replaces peers (no ghost from before)", async () => {
    const { client, sockets } = setup();
    const inits: string[][] = [];
    client.on("init", () => inits.push([...client.peers.keys()]));
    client.connect();
    await flush();
    sockets[0]!.open();
    sockets[0]!.msg({ t: "init", you: "a", peers: [peer("a"), peer("ghost")], fire: 0 });
    sockets[0]!.msg({ t: "join", p: peer("late") });
    expect([...client.peers.keys()].sort()).toEqual(["a", "ghost", "late"]);

    sockets[0]!.serverClose(1006);
    await vi.advanceTimersByTimeAsync(500);
    sockets[1]!.open();
    sockets[1]!.msg({ t: "init", you: "a2", peers: [peer("a2"), peer("other")], fire: 3 });
    expect([...client.peers.keys()].sort()).toEqual(["a2", "other"]);
    expect(client.you).toBe("a2");
    expect(inits).toHaveLength(2);
  });

  it("join/leave/st keep the peer map current", async () => {
    const { client, sockets } = setup();
    client.connect();
    await flush();
    const ws = sockets[0]!;
    ws.open();
    ws.msg({ t: "init", you: "a", peers: [peer("a"), peer("b")], fire: 0 });
    ws.msg({ t: "st", ps: [["b", 100, 200]] });
    expect(client.peers.get("b")).toMatchObject({ x: 100, y: 200 });
    ws.msg({ t: "leave", id: "b" });
    expect(client.peers.has("b")).toBe(false);
  });

  it("full → rejoin without room", async () => {
    const { client, sockets, joinCampfire } = setup();
    client.connect("p-7");
    await flush();
    sockets[0]!.open();
    sockets[0]!.msg({ t: "full" });
    sockets[0]!.serverClose(4001);
    await vi.advanceTimersByTimeAsync(500);
    expect(joinCampfire).toHaveBeenCalledTimes(2);
    expect(joinCampfire).toHaveBeenLastCalledWith(undefined);
  });

  it("repeated full responses back off (no tight rejoin loop)", async () => {
    const { client, sockets, joinCampfire } = setup();
    client.connect();
    await flush();
    for (const [i, w] of [500, 1000, 2000, 4000, 8000, 8000].entries()) {
      const ws = sockets[i]!;
      ws.open();
      ws.msg({ t: "full" });
      ws.serverClose(4001);
      await vi.advanceTimersByTimeAsync(w - 1);
      expect(joinCampfire).toHaveBeenCalledTimes(i + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(joinCampfire).toHaveBeenCalledTimes(i + 2);
      expect(joinCampfire).toHaveBeenLastCalledWith(undefined);
    }
  });

  it("full in a g-room → status full, no rejoin", async () => {
    const { client, sockets, joinCampfire } = setup();
    const st: string[] = [];
    client.on("status", (s) => st.push(s));
    client.connect("g-xyz");
    await flush();
    sockets[0]!.msg({ t: "full" });
    sockets[0]!.serverClose(4001);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(joinCampfire).toHaveBeenCalledTimes(1);
    expect(st.at(-1)).toBe("full");
  });

  it("4000 (replaced by another window) → status replaced, never reconnects", async () => {
    const { client, sockets, joinCampfire } = setup();
    const st: string[] = [];
    client.on("status", (s) => st.push(s));
    client.connect();
    await flush();
    sockets[0]!.open();
    sockets[0]!.serverClose(4000);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(joinCampfire).toHaveBeenCalledTimes(1);
    expect(st.at(-1)).toBe("replaced");
  });

  it("join 403/404 → status denied, no retry", async () => {
    const { client, joinCampfire } = setup();
    const st: string[] = [];
    client.on("status", (s) => st.push(s));
    joinCampfire.mockRejectedValueOnce(Object.assign(new Error("x"), { status: 403, reason: "forbidden" }));
    client.connect("g-x");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(joinCampfire).toHaveBeenCalledTimes(1);
    expect(st.at(-1)).toBe("denied");
  });

  it("close() stops reconnecting and closes the socket (no leaked timers)", async () => {
    const { client, sockets, joinCampfire } = setup();
    client.connect();
    await flush();
    sockets[0]!.open();
    sockets[0]!.serverClose(1006);
    client.close();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(joinCampfire).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);

    // close while a socket is open
    const b = setup();
    b.client.connect();
    await flush();
    b.sockets[0]!.open();
    b.client.move(1, 1);
    b.client.close();
    expect(b.sockets[0]!.closedWith).toBe(1000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("emote() sends emo and is locally rate limited (server drops > 2/s)", async () => {
    const { client, sockets } = setup();
    client.connect();
    await flush();
    sockets[0]!.open();
    expect(client.emote("fire")).toBe(true);
    expect(client.emote("cry")).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(client.emote("cry")).toBe(true);
    expect(sockets[0]!.sent).toEqual([
      { t: "emo", e: "fire" },
      { t: "emo", e: "cry" },
    ]);
  });

  it("sends ping every 20s while open; raw pong is not parsed as JSON and keeps the link alive", async () => {
    const { client, sockets, joinCampfire } = setup();
    client.connect();
    await flush();
    const ws = sockets[0]!;
    ws.open();
    ws.msg({ t: "init", you: "a", peers: [peer("a")], fire: 0 });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(ws.sent.filter((m) => m === "ping")).toHaveLength(1);
    // pongs keep arriving → no reconnect even after minutes
    for (let i = 0; i < 10; i++) {
      expect(() => ws.raw("pong")).not.toThrow();
      await vi.advanceTimersByTimeAsync(20_000);
    }
    expect(joinCampfire).toHaveBeenCalledTimes(1);
    expect(ws.closedWith).toBeNull();
    expect(client.peers.size).toBe(1);
  });

  it("watchdog: 45s with no message of any kind → closes and reconnects via backoff", async () => {
    const { client, sockets, joinCampfire } = setup();
    const st: string[] = [];
    client.on("status", (s) => st.push(s));
    client.connect();
    await flush();
    const ws = sockets[0]!;
    ws.open();
    ws.msg({ t: "init", you: "a", peers: [peer("a")], fire: 0 });
    await vi.advanceTimersByTimeAsync(44_999);
    expect(joinCampfire).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(ws.closedWith).not.toBeNull();
    expect(st.at(-1)).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(499);
    expect(joinCampfire).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(joinCampfire).toHaveBeenCalledTimes(2);
    expect(sockets).toHaveLength(2);
    client.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("forwards emo and burned events", async () => {
    const { client, sockets } = setup();
    const got: unknown[] = [];
    client.on("emo", (m) => got.push(m));
    client.on("burned", (m) => got.push(m));
    client.connect();
    await flush();
    sockets[0]!.msg({ t: "emo", id: "b", e: "laugh" });
    sockets[0]!.msg({ t: "burned", fire: 2, text: null, cond: null, nick: null });
    expect(got).toEqual([
      { t: "emo", id: "b", e: "laugh" },
      { t: "burned", fire: 2, text: null, cond: null, nick: null },
    ]);
  });
});

describe("burn toast copy", () => {
  it("public and private burn toasts use the exact copy", async () => {
    const { formatBurnToast } = await import("@shared/copy");
    expect(formatBurnToast({ text: "라면 국물", cond: "사과", nick: "참새" })).toBe(
      "🔥 참새님이 '라면 국물' 원한을 태웠습니다 (사과로 해결)",
    );
    expect(formatBurnToast({ text: null, cond: null, nick: null })).toBe("🔥 누군가 사소한 원한 하나를 태웠습니다");
  });
  it("picks 로/으로 after the condition's last syllable", async () => {
    const { formatBurnToast } = await import("@shared/copy");
    const t = (cond: string) => formatBurnToast({ text: "x", cond, nick: "n" }).match(/\((.*) 해결\)$/)![1];
    expect(t("떡볶이 한 번")).toBe("떡볶이 한 번으로"); // 받침
    expect(t("사과 편지 이")).toBe("사과 편지 이로"); // no 받침
    expect(t("한 달")).toBe("한 달로"); // ㄹ
    expect(t("치킨 3")).toBe("치킨 3으로"); // 삼
    expect(t("치킨 2")).toBe("치킨 2로"); // 이
    expect(t("커피 10")).toBe("커피 10으로"); // 영
    expect(t("커피 6")).toBe("커피 6으로"); // 육
    expect(t("coffee")).toBe("coffee로"); // fallback
    expect(t("사과!")).toBe("사과!로"); // non-Hangul ending → 로
  });
});
