import { DurableObject } from "cloudflare:workers";
import { ROOM_CAPACITY, TICK_MS } from "../../shared/limits";
import { EMOTES, FIRE_DECAY_MS, MAP_H, MAP_W, MAX_FIRE, type BurnNotice, type Peer, type ServerMsg } from "../../shared/protocol";
import type { Emote, HanbokColor, Species } from "../../shared/types";
import type { Env } from "../env";
import type { Lobby } from "./lobby";
import { verifyTicket } from "./ticket";

/** Stored per socket via serializeAttachment so it survives hibernation. */
interface Attachment {
  uid: string;
  peer: Peer;
  /** Set when a newer socket for the same uid took over; its close must not broadcast `leave`. */
  replaced?: true;
  /** Last time (ms) a message arrived on this socket; refreshed lazily (only when ≥ SEEN_REFRESH_MS stale). */
  seen?: number;
}

interface Fire {
  level: number;
  updatedAt: number;
}

const SPECIES: readonly Species[] = ["bird", "mouse"];
const COLORS: readonly HanbokColor[] = ["dahong", "jjok", "songhwa", "yeondu", "bunhong"];
const MV_PER_S = 20;
const EMO_PER_S = 2;
const REPORT_THROTTLE_MS = 500;
/** Dead-socket sweep: while sockets are live, every SWEEP_MS drop those silent for > STALE_MS. */
export const SWEEP_MS = 30_000;
export const STALE_MS = 60_000;
const SEEN_REFRESH_MS = 10_000;
/** Re-report occupancy at least this often while occupied (Lobby staleness is 2 minutes). */
const LOBBY_REFRESH_MS = 60_000;

const clamp = (v: number, max: number) => Math.round(Math.min(max, Math.max(0, v)));
const att = (ws: WebSocket) => ws.deserializeAttachment() as Attachment | null;

/** Lazily decayed fire: -1 per FIRE_DECAY_MS since updatedAt, never below 0. */
export function decayFire(f: Fire | undefined, now: number): Fire {
  if (!f) return { level: 0, updatedAt: now };
  const steps = Math.floor((now - f.updatedAt) / FIRE_DECAY_MS);
  const level = Math.max(0, f.level - steps);
  return { level, updatedAt: level === 0 ? now : f.updatedAt + steps * FIRE_DECAY_MS };
}

/**
 * One campfire room (`p-{n}` or `g-{grudgeId}`). Uses the WebSocket Hibernation API:
 * the peer list lives in socket attachments, so all in-memory fields below are caches
 * that may be lost on hibernation and are rebuilt (or safely reset) on wake.
 */
export class CampfireRoom extends DurableObject<Env> {
  private room: string | null = null;
  /** Peer ids whose position changed since the last tick. `null` = fresh instance (send everyone once). */
  private dirty: Set<string> | null = null;
  private alarmAt: number | null | undefined = undefined; // undefined = unknown (fresh instance)
  private rate = new WeakMap<WebSocket, { mv: number[]; emo: number[] }>();
  private lastReport = 0;
  private reportDue: number | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answered by the runtime without waking the DO; the reply time is read back in the sweep.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    // Woken with sockets attached → pending dirty marks may have been lost; the first tick sends everyone.
    if (ctx.getWebSockets().length === 0) this.dirty = new Set();
    ctx.blockConcurrencyWhile(async () => {
      this.room = (await ctx.storage.get<string>("name")) ?? null;
    });
  }

  /** Open, non-replaced sockets with their attachments. */
  private live(except?: WebSocket): { ws: WebSocket; a: Attachment }[] {
    const out: { ws: WebSocket; a: Attachment }[] = [];
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except || ws.readyState !== WebSocket.OPEN) continue;
      const a = att(ws);
      if (a && !a.replaced) out.push({ ws, a });
    }
    return out;
  }

  private send(ws: WebSocket, msg: ServerMsg): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // socket already gone; its close handler cleans up
    }
  }

  private broadcast(msg: ServerMsg, except?: WebSocket): void {
    const s = JSON.stringify(msg);
    for (const { ws } of this.live(except)) {
      try {
        ws.send(s);
      } catch {
        /* closed */
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("expected websocket", { status: 426 });
    const url = new URL(request.url);
    const name = decodeURIComponent(url.pathname.split("/").pop() ?? "");
    // Verify before touching storage: an unauthenticated request must not create/name this DO.
    const t = await verifyTicket(this.env.TICKET_SECRET, url.searchParams.get("t") ?? "");
    if (
      !t ||
      !name ||
      t.room !== (this.room ?? name) ||
      typeof t.uid !== "string" ||
      !t.uid ||
      typeof t.nick !== "string" ||
      !SPECIES.includes(t.species) ||
      !COLORS.includes(t.color)
    ) {
      return new Response("unauthorized", { status: 401 });
    }
    if (this.room === null) {
      this.room = name;
      await this.ctx.storage.put("name", name);
    }

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    const peers = this.live();
    const same = peers.filter((p) => p.a.uid === t.uid);
    if (peers.length - same.length >= ROOM_CAPACITY) {
      server.accept(); // not hibernatable: it never joins the room
      server.send(JSON.stringify({ t: "full" } satisfies ServerMsg));
      server.close(4001, "full");
      return new Response(null, { status: 101, webSocket: client });
    }

    // Same uid reconnecting: retire the old socket(s) before the new one joins.
    for (const old of same) {
      old.ws.serializeAttachment({ ...old.a, replaced: true } satisfies Attachment);
      this.broadcast({ t: "leave", id: old.a.peer.id }, old.ws);
      try {
        old.ws.close(4000, "replaced");
      } catch {
        /* already closing */
      }
    }

    const peer: Peer = {
      id: crypto.randomUUID().slice(0, 8),
      nick: t.nick,
      species: t.species,
      color: t.color,
      x: Math.round(MAP_W / 2 + (Math.random() - 0.5) * 160),
      y: Math.round(MAP_H / 2 + 60 + (Math.random() - 0.5) * 60),
    };
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ uid: t.uid, peer, seen: Date.now() } satisfies Attachment);
    // peers includes the joiner itself (with its spawn position); the client finds itself via `you`.
    this.send(server, { t: "init", you: peer.id, peers: this.live().map((o) => o.a.peer), fire: await this.fireLevel() });
    this.broadcast({ t: "join", p: peer }, server);
    await this.countChanged();
    await this.schedule(Date.now() + SWEEP_MS);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== "string" || raw.length > 256) return;
    const a = att(ws);
    if (!a || a.replaced) return;
    const now = Date.now();
    if (now - (a.seen ?? 0) >= SEEN_REFRESH_MS) {
      a.seen = now;
      ws.serializeAttachment(a);
    }
    let m: unknown;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (!m || typeof m !== "object") return;
    const msg = m as { t?: unknown; x?: unknown; y?: unknown; e?: unknown };
    if (msg.t === "mv") {
      if (typeof msg.x !== "number" || typeof msg.y !== "number" || !Number.isFinite(msg.x) || !Number.isFinite(msg.y)) return;
      if (!this.allow(ws, "mv", MV_PER_S)) return;
      a.peer.x = clamp(msg.x, MAP_W);
      a.peer.y = clamp(msg.y, MAP_H);
      ws.serializeAttachment(a);
      this.dirty?.add(a.peer.id);
      await this.schedule(Date.now() + TICK_MS);
    } else if (msg.t === "emo") {
      if (typeof msg.e !== "string" || !EMOTES.includes(msg.e as Emote)) return;
      if (!this.allow(ws, "emo", EMO_PER_S)) return;
      this.broadcast({ t: "emo", id: a.peer.id, e: msg.e as Emote });
    }
    // anything else (incl. chat): ignored — there is no chat path
  }

  async webSocketClose(ws: WebSocket, code: number, _reason: string, _wasClean: boolean): Promise<void> {
    await this.drop(ws, code);
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    await this.drop(ws, 1011);
  }

  private async drop(ws: WebSocket, code: number): Promise<void> {
    const a = att(ws);
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, "bye");
    } catch {
      /* already closed */
    }
    // A replaced socket's leave was already broadcast when the new one joined (guards on socket identity).
    if (a && !a.replaced) {
      a.replaced = true; // make a later error/close for the same socket a no-op
      try {
        ws.serializeAttachment(a);
      } catch {
        /* closed sockets may refuse; harmless */
      }
      this.broadcast({ t: "leave", id: a.peer.id }, ws);
      this.dirty?.delete(a.peer.id);
    }
    await this.countChanged(ws);
  }

  /** Sliding 1s window per socket; resets on hibernation (acceptable). */
  private allow(ws: WebSocket, kind: "mv" | "emo", max: number): boolean {
    let r = this.rate.get(ws);
    if (!r) this.rate.set(ws, (r = { mv: [], emo: [] }));
    const now = Date.now();
    const list = r[kind].filter((ts) => now - ts < 1000);
    r[kind] = list;
    if (list.length >= max) return false;
    list.push(now);
    return true;
  }

  /** Ensure an alarm fires no later than `at` (never pushes an earlier pending alarm back). */
  private async schedule(at: number): Promise<void> {
    if (this.alarmAt === undefined) this.alarmAt = await this.ctx.storage.getAlarm();
    if (this.alarmAt !== null && this.alarmAt <= at) return;
    this.alarmAt = at;
    await this.ctx.storage.setAlarm(at);
  }

  /** Last sign of life: max(auto-response "pong" time, last message time). */
  private lastSeen(ws: WebSocket, a: Attachment): number {
    const pong = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
    return Math.max(pong, a.seen ?? 0);
  }

  /** Drop sockets that went silent (no ping, no message) for more than STALE_MS — no ghost avatars. */
  private async sweep(now: number): Promise<void> {
    for (const { ws, a } of this.live()) {
      if (now - this.lastSeen(ws, a) > STALE_MS) await this.drop(ws, 1001);
    }
  }

  async alarm(): Promise<void> {
    this.alarmAt = null;
    const now = Date.now();
    await this.sweep(now);
    // Position tick: changed positions only. After a wake the dirty set is unknown → send all once.
    const fresh = this.dirty === null;
    const live = this.live();
    const ps: [string, number, number][] = [];
    for (const { a } of live) if (fresh || this.dirty!.has(a.peer.id)) ps.push([a.peer.id, a.peer.x, a.peer.y]);
    this.dirty = new Set();
    if (ps.length) this.broadcast({ t: "st", ps });
    // Trailing lobby report (or an unknown one after wake).
    if (this.reportDue !== null && now >= this.reportDue) await this.report(live.length);
    else if (fresh) await this.report(live.length);
    // Heartbeat report: the Lobby treats counts older than 2 minutes as 0.
    else if (live.length && now - this.lastReport >= LOBBY_REFRESH_MS) await this.report(live.length);
    if (this.reportDue !== null) await this.schedule(this.reportDue);
    // Keep sweeping while anyone is connected (schedule() keeps the earliest deadline).
    if (live.length) await this.schedule(now + SWEEP_MS);
  }

  /** Report occupancy to the Lobby for public rooms, at most once per 500ms; the last value is always delivered. */
  private async countChanged(closing?: WebSocket): Promise<void> {
    if (!this.room?.startsWith("p-")) return;
    const now = Date.now();
    if (now - this.lastReport >= REPORT_THROTTLE_MS) {
      await this.report(this.live(closing).length);
    } else {
      this.reportDue = this.lastReport + REPORT_THROTTLE_MS;
      await this.schedule(this.reportDue);
    }
  }

  private async report(count: number): Promise<void> {
    if (!this.room?.startsWith("p-")) return;
    this.lastReport = Date.now();
    this.reportDue = null;
    const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby")) as unknown as DurableObjectStub<Lobby>;
    try {
      await lobby.report(this.room, count);
    } catch {
      // occupancy is advisory; rooms enforce capacity themselves
    }
  }

  private async fireLevel(): Promise<number> {
    return decayFire(await this.ctx.storage.get<Fire>("fire"), Date.now()).level;
  }

  /** RPC from the burn route (fire-and-forget). `b` is null for private burns. */
  async announceBurn(b: BurnNotice | null): Promise<void> {
    const now = Date.now();
    const f = decayFire(await this.ctx.storage.get<Fire>("fire"), now);
    const next: Fire = { level: Math.min(MAX_FIRE, f.level + 1), updatedAt: f.level === 0 ? now : f.updatedAt };
    await this.ctx.storage.put("fire", next);
    const ok = b && typeof b.text === "string" && typeof b.cond === "string" && typeof b.nick === "string";
    this.broadcast({
      t: "burned",
      fire: next.level,
      text: ok ? b.text : null,
      cond: ok ? b.cond : null,
      nick: ok ? b.nick : null,
    });
  }
}
