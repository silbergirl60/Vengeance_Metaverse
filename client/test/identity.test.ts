import { describe, expect, it, vi } from "vitest";
import { createIdentityStore, defaultStorage } from "../src/identity";

const mem = (): Storage => {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    get length() {
      return m.size;
    },
  };
};

describe("identity store", () => {
  it("storage that throws on getItem → memory fallback, persisted=false", () => {
    const s = createIdentityStore({
      getItem() {
        throw new Error("blocked");
      },
      setItem() {},
    } as unknown as Storage);
    expect(s.get()).toBeNull();
    s.set("k1");
    expect(s.get()).toBe("k1");
    expect(s.persisted).toBe(false);
  });
  it("storage that throws on setItem → memory fallback, persisted=false", () => {
    const s = createIdentityStore({
      getItem: () => null,
      setItem() {
        throw new DOMException("quota", "QuotaExceededError");
      },
    } as unknown as Storage);
    s.set("k2");
    expect(s.get()).toBe("k2");
    expect(s.persisted).toBe(false);
  });
  it("null storage → memory fallback", () => {
    const s = createIdentityStore(null);
    s.set("k3");
    expect(s.get()).toBe("k3");
    expect(s.persisted).toBe(false);
  });
  it("working storage persists under sasohan.key (shared with link pages)", () => {
    const st = mem();
    const s = createIdentityStore(st);
    s.set("k4");
    expect(st.getItem("sasohan.key")).toBe("k4");
    expect(s.persisted).toBe(true);
    expect(createIdentityStore(st).get()).toBe("k4");
  });
  it("defaultStorage returns null when the localStorage property access throws", () => {
    const orig = Object.getOwnPropertyDescriptor(window, "localStorage")!;
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new Error("denied");
      },
    });
    try {
      expect(defaultStorage()).toBeNull();
    } finally {
      Object.defineProperty(window, "localStorage", orig);
    }
  });
});

describe("restoreFromCookie (SPA boot)", () => {
  it("no stored key → adopts the cookie's key from /api/session/key", async () => {
    const { restoreFromCookie } = await import("../src/identity");
    const s = createIdentityStore(mem());
    await restoreFromCookie(s, async () => ({ deviceKey: "from-cookie" }));
    expect(s.get()).toBe("from-cookie");
  });
  it("storage blocked → key kept in memory", async () => {
    const { restoreFromCookie } = await import("../src/identity");
    const s = createIdentityStore(null);
    await restoreFromCookie(s, async () => ({ deviceKey: "mem-key" }));
    expect(s.get()).toBe("mem-key");
    expect(s.persisted).toBe(false);
  });
  it("existing key → no request; 404 → stays empty", async () => {
    const { restoreFromCookie } = await import("../src/identity");
    const s = createIdentityStore(mem());
    s.set("mine");
    const f = vi.fn(async () => ({ deviceKey: "other" }));
    await restoreFromCookie(s, f);
    expect(f).not.toHaveBeenCalled();
    expect(s.get()).toBe("mine");
    const e = createIdentityStore(mem());
    await restoreFromCookie(e, async () => Promise.reject(Object.assign(new Error("404"), { status: 404 })));
    expect(e.get()).toBeNull();
  });
  it("api.sessionKey POSTs /api/session/key with X-Sasohan: 1", async () => {
    const { createApi } = await import("../src/api");
    const f = vi.fn(async (..._a: unknown[]) => new Response(JSON.stringify({ deviceKey: "k", user: {} }), { status: 200 }));
    const r = await createApi(() => null, f as unknown as typeof fetch).sessionKey();
    expect(r.deviceKey).toBe("k");
    const [path, init] = f.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/session/key");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["X-Sasohan"]).toBe("1");
  });
});
