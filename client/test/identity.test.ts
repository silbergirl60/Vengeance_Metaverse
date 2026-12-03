import { describe, expect, it } from "vitest";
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
