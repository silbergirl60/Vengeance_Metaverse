import type { Emote } from "@shared/types";
import { isPublicRoom, type ClientMsg, type Peer, type ServerMsg } from "@shared/protocol";

/** What the scene needs to show about the connection. */
export type CampfireStatus =
  | "connecting"
  | "open" // init received
  | "reconnecting"
  | "replaced" // 4000: a newer window of the same user took over — never reconnect
  | "full" // g-room is full
  | "denied" // ticket refused (403/404): not allowed in this room
  | "closed";

/** Subset of WebSocket the client uses (injectable for tests). */
export interface SocketLike {
  readonly readyState: number;
  onopen: ((e: never) => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: { code: number }) => void) | null;
  send(data: string): void;
  close(code?: number): void;
}

export interface CampfireApi {
  joinCampfire(room?: string): Promise<{ room: string; ticket: string; wsUrl: string }>;
}

export interface CampfireClientOptions {
  api: CampfireApi;
  wsFactory?: (url: string) => SocketLike;
  /** `ws(s)://host` the `wsUrl` path is appended to; defaults to the page's origin. */
  origin?: string;
}

type ByT<T extends ServerMsg["t"]> = Extract<ServerMsg, { t: T }>;
interface Events {
  init: ByT<"init">;
  join: ByT<"join">;
  leave: ByT<"leave">;
  st: ByT<"st">;
  emo: ByT<"emo">;
  burned: ByT<"burned">;
  status: CampfireStatus;
}
type Listener<K extends keyof Events> = (v: Events[K]) => void;

export const MOVE_INTERVAL_MS = 100;
export const EMOTE_COOLDOWN_MS = 500;
/** Heartbeat: "ping" every PING_MS while open; silence (no message, incl. "pong") for WATCHDOG_MS = dead link. */
export const PING_MS = 20_000;
export const WATCHDOG_MS = 45_000;
const BACKOFF_BASE_MS = 500;
const BACKOFF_MAX_MS = 8000;
const OPEN = 1;
const CLOSE_REPLACED = 4000;
const CLOSE_FULL = 4001;

const defaultOrigin = () => `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}`;

/**
 * Realtime link to a campfire room. Reconnects on its own with a fresh ticket (backoff 0.5→8s,
 * reset by a successful `init`); `init` replaces the peer map wholesale so no avatar from a
 * previous connection survives. `close()` stops everything (no sockets or timers left behind).
 */
export class CampfireClient {
  /** Room currently joined (server-assigned for the public lobby). */
  room: string | undefined;
  you: string | null = null;
  peers = new Map<string, Peer>();
  fire = 0;

  private readonly api: CampfireApi;
  private readonly wsFactory: (url: string) => SocketLike;
  private readonly origin: string;
  private ws: SocketLike | null = null;
  private stopped = true;
  private attempt = 0;
  private gen = 0; // bumps on every (re)connect / close; stale async work checks it
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private moveTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private pendingMove: { x: number; y: number } | null = null;
  private lastEmote = -Infinity;
  private sawFull = false;
  private listeners = new Map<keyof Events, Set<Listener<never>>>();

  constructor(opts: CampfireClientOptions) {
    this.api = opts.api;
    this.wsFactory = opts.wsFactory ?? ((url) => new WebSocket(url) as unknown as SocketLike);
    this.origin = opts.origin ?? defaultOrigin();
  }

  on<K extends keyof Events>(type: K, cb: Listener<K>): () => void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(cb as Listener<never>);
    return () => set.delete(cb as Listener<never>);
  }

  connect(room?: string): void {
    this.close();
    this.stopped = false;
    this.room = room;
    this.attempt = 0;
    void this.open();
  }

  /** Records the latest position; at most one `mv` per MOVE_INTERVAL_MS goes out (≤ 10/s). */
  move(x: number, y: number): void {
    this.pendingMove = { x, y };
    if (this.moveTimer !== null || this.stopped) return;
    this.moveTimer = setTimeout(() => {
      this.moveTimer = null;
      const m = this.pendingMove;
      this.pendingMove = null;
      if (m) this.send({ t: "mv", x: m.x, y: m.y });
    }, MOVE_INTERVAL_MS);
  }

  /** Sends an emote; false (nothing sent) while cooling down or not connected. */
  emote(e: Emote): boolean {
    const now = Date.now();
    if (now - this.lastEmote < EMOTE_COOLDOWN_MS) return false;
    if (!this.send({ t: "emo", e })) return false;
    this.lastEmote = now;
    return true;
  }

  close(): void {
    const wasRunning = !this.stopped;
    this.stopped = true;
    this.gen++;
    this.clearTimers();
    this.dropSocket(1000);
    if (wasRunning) this.emit("status", "closed");
  }

  private emit<K extends keyof Events>(type: K, v: Events[K]): void {
    this.listeners.get(type)?.forEach((cb) => (cb as Listener<K>)(v));
  }

  private send(m: ClientMsg): boolean {
    if (!this.ws || this.ws.readyState !== OPEN) return false;
    this.ws.send(JSON.stringify(m));
    return true;
  }

  private clearTimers(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    if (this.moveTimer !== null) clearTimeout(this.moveTimer);
    this.retryTimer = this.moveTimer = null;
    this.pendingMove = null;
    this.stopHeartbeat();
  }

  private stopHeartbeat(): void {
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    if (this.watchdog !== null) clearTimeout(this.watchdog);
    this.pingTimer = this.watchdog = null;
  }

  /** (Re)arms the silence watchdog: no message for WATCHDOG_MS → treat the socket as closed. */
  private feedWatchdog(ws: SocketLike): void {
    if (this.watchdog !== null) clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => {
      this.watchdog = null;
      if (this.ws !== ws) return;
      this.stopHeartbeat();
      this.dropSocket(4002);
      this.onClose(1006);
    }, WATCHDOG_MS);
  }

  private dropSocket(code: number): void {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    ws.onopen = ws.onmessage = ws.onclose = null;
    try {
      ws.close(code);
    } catch {
      /* already closed */
    }
  }

  /** Stops for good (no reconnect) and reports why. */
  private halt(status: CampfireStatus): void {
    this.stopped = true;
    this.gen++;
    this.clearTimers();
    this.dropSocket(1000);
    this.emit("status", status);
  }

  private async open(): Promise<void> {
    const gen = ++this.gen;
    this.sawFull = false;
    this.emit("status", this.attempt === 0 ? "connecting" : "reconnecting");
    let r: { room: string; wsUrl: string };
    try {
      r = await this.api.joinCampfire(this.room);
    } catch (e) {
      if (gen !== this.gen) return;
      const status = (e as { status?: number }).status;
      // 4xx (bad room, not allowed, no identity) won't fix itself; network/5xx/429 are retried.
      if (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429) return this.halt("denied");
      return this.retry();
    }
    if (gen !== this.gen) return;
    this.room = r.room;
    const ws = this.wsFactory(this.origin + r.wsUrl);
    this.ws = ws;
    this.stopHeartbeat();
    this.feedWatchdog(ws);
    this.pingTimer = setInterval(() => {
      if (this.ws === ws && ws.readyState === OPEN) ws.send("ping");
    }, PING_MS);
    ws.onmessage = (e) => {
      if (this.ws === ws) this.feedWatchdog(ws);
      if (typeof e.data !== "string" || e.data === "pong") return;
      let m: ServerMsg;
      try {
        m = JSON.parse(e.data) as ServerMsg;
      } catch {
        return;
      }
      this.handle(m);
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.stopHeartbeat();
      this.onClose(e.code);
    };
  }

  private handle(m: ServerMsg): void {
    switch (m.t) {
      case "init":
        this.attempt = 0;
        this.you = m.you;
        this.fire = m.fire;
        this.peers = new Map(m.peers.map((p) => [p.id, { ...p }]));
        this.emit("init", m);
        this.emit("status", "open");
        return;
      case "join":
        this.peers.set(m.p.id, { ...m.p });
        return this.emit("join", m);
      case "leave":
        this.peers.delete(m.id);
        return this.emit("leave", m);
      case "st":
        for (const [id, x, y] of m.ps) {
          const p = this.peers.get(id);
          if (p) {
            p.x = x;
            p.y = y;
          }
        }
        return this.emit("st", m);
      case "emo":
        return this.emit("emo", m);
      case "burned":
        this.fire = m.fire;
        return this.emit("burned", m);
      case "full":
        this.sawFull = true;
        return;
    }
  }

  private onClose(code: number): void {
    if (this.stopped) return;
    if (code === CLOSE_REPLACED) return this.halt("replaced");
    if (code === CLOSE_FULL || this.sawFull) {
      if (this.room === undefined || isPublicRoom(this.room)) {
        this.room = undefined; // the lobby picks another public room — backed off, lobby counts can be stale
        return this.retry();
      }
      return this.halt("full");
    }
    this.retry();
  }

  private retry(): void {
    if (this.stopped) return;
    const delay = Math.min(BACKOFF_BASE_MS * 2 ** this.attempt, BACKOFF_MAX_MS);
    this.attempt++;
    this.emit("status", "reconnecting");
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.open();
    }, delay);
  }
}
