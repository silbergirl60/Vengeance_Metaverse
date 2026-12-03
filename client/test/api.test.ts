import { describe, expect, it, vi } from "vitest";
import { ApiError, createApi } from "../src/api";

const res = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("api", () => {
  it("attaches Device header and maps 429 body to ApiError{status:429, reason:'daily_limit'}", async () => {
    const f = vi.fn(async (..._a: unknown[]) => res(429, { error: "rate_limited", reason: "daily_limit" }));
    const api = createApi(() => "KEY", f as unknown as typeof fetch);
    const err = await api.createGrudge({ recipientNick: "a", content: "b", condition: "c" }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(429);
    expect(err.reason).toBe("daily_limit");
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).Authorization).toBe("Device KEY");
    expect(f.mock.calls[0]![0]).toBe("/api/grudges");
  });
  it("401 with only {error} falls back to error as reason; no key → no header", async () => {
    const f = vi.fn(async (..._a: unknown[]) => res(401, { error: "unauthorized" }));
    const api = createApi(() => null, f as unknown as typeof fetch);
    const err = await api.me().catch((e) => e);
    expect(err.status).toBe(401);
    expect(err.reason).toBe("unauthorized");
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });
  it("burn posts {public, room}; wall passes before; 204 resolves", async () => {
    const f = vi.fn(async (..._a: unknown[]) => res(200, { ok: 1 }));
    const api = createApi(() => "K", f as unknown as typeof fetch);
    await api.burn("g1", true, "r1");
    const [u, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(u).toBe("/api/grudges/g1/burn");
    expect(JSON.parse(init.body as string)).toEqual({ public: true, room: "r1" });
    await api.wall(123);
    expect(f.mock.calls[1]![0]).toBe("/api/wall?before=123");
    const g = vi.fn(async () => new Response(null, { status: 204 }));
    await expect(createApi(() => "K", g as unknown as typeof fetch).resolve("x")).resolves.toBeUndefined();
  });
  it("network failure → ApiError status 0 reason network", async () => {
    const api = createApi(() => "K", (async () => {
      throw new TypeError("x");
    }) as unknown as typeof fetch);
    const err = await api.visitors().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(0);
    expect(err.reason).toBe("network");
  });
});
