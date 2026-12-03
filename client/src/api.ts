import type { GrudgeView, PublicUser, ThanksView } from "@shared/types";
import { identity } from "./identity";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
  ) {
    super(`${status} ${reason}`);
  }
}

export interface Ledger {
  written: GrudgeView[];
  owed: GrudgeView[];
  thanksSent: ThanksView[];
  thanksReceived: ThanksView[];
}
export interface WallLock {
  id: string;
  color: string;
  text: string | null;
  authorNick: string | null;
  lockedAt: number;
}

export function createApi(getKey: () => string | null, f: typeof fetch = (...a) => fetch(...a)) {
  async function req<T>(method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<T> {
    const headers: Record<string, string> = { ...extra };
    const key = getKey();
    if (key) headers.Authorization = `Device ${key}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    let res: Response;
    try {
      res = await f(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new ApiError(0, "network");
    }
    if (res.status === 204) return undefined as T;
    const data = (await res.json().catch(() => null)) as { error?: string; reason?: string } | null;
    if (!res.ok) throw new ApiError(res.status, data?.reason ?? data?.error ?? "unknown");
    return data as T;
  }
  const post = <T>(p: string, b: unknown = {}) => req<T>("POST", p, b);
  return {
    createUser: (b: { nickname: string; species: string; color: string }) =>
      post<{ user: PublicUser; deviceKey: string; recoveryCode: string }>("/api/users", b),
    recover: (code: string) => post<{ user: PublicUser; deviceKey: string }>("/api/recover", { code }),
    me: () => req<{ user: PublicUser }>("GET", "/api/me"),
    /** Device key behind the `sk` cookie a link page set (404 when there is none). */
    sessionKey: () => req<{ user: PublicUser; deviceKey: string }>("POST", "/api/session/key", {}, { "X-Sasohan": "1" }),
    ledger: () => req<Ledger>("GET", "/api/ledger"),
    createGrudge: (b: { recipientNick: string; content: string; condition: string }) =>
      post<{ grudge: GrudgeView; link: string }>("/api/grudges", b),
    deleteGrudge: (id: string) => req<void>("DELETE", `/api/grudges/${encodeURIComponent(id)}`),
    resolve: (id: string) => post<{ grudge: GrudgeView }>(`/api/grudges/${encodeURIComponent(id)}/resolve`).then(() => undefined),
    burn: (id: string, isPublic: boolean, room?: string) =>
      post<{ grudge: GrudgeView }>(`/api/grudges/${encodeURIComponent(id)}/burn`, { public: isPublic, room }),
    createThanks: (b: { recipientNick: string; content: string; isPublic?: boolean }) =>
      post<{ thanks: ThanksView; link: string }>("/api/thanks", b),
    wall: (before?: number) =>
      req<{ locks: WallLock[]; next: number | null }>("GET", `/api/wall${before === undefined ? "" : `?before=${before}`}`),
    joinCampfire: (room?: string) => post<{ room: string; ticket: string; wsUrl: string }>("/api/campfire/join", { room }),
    visitors: () => req<{ total: number }>("GET", "/api/visitors"),
  };
}

export const api = createApi(() => identity.get());
