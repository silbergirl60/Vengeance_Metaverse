import { describe, expect, it, vi } from "vitest";
import { LOAD_FAILED_TEXT, loadPage, resolveRoute, safeNext, type Page } from "../src/ui/router";

describe("resolveRoute", () => {
  it("/ → /ledger with identity, /start without", () => {
    expect(resolveRoute("/", true)).toEqual({ redirect: "/ledger" });
    expect(resolveRoute("/", false)).toEqual({ redirect: "/start" });
  });
  it("identity-only routes redirect to /start when missing", () => {
    for (const p of ["/ledger", "/play", "/wall"]) {
      expect(resolveRoute(p, false)).toEqual({ redirect: `/start?next=${encodeURIComponent(p)}` });
      expect("redirect" in resolveRoute(p, true)).toBe(false);
    }
  });
  it("/start is open; with identity it still renders (re-onboard/recover)", () => {
    expect(resolveRoute("/start", false)).toEqual({ route: "/start" });
    expect(resolveRoute("/start", true)).toEqual({ route: "/start" });
  });
  it("unknown path → home redirect", () => {
    expect(resolveRoute("/nope", true)).toEqual({ redirect: "/ledger" });
    expect(resolveRoute("/nope", false)).toEqual({ redirect: "/start" });
  });
});

describe("next= preservation", () => {
  it("identity redirect keeps path+query as next", () => {
    expect(resolveRoute("/play", false, "?room=g-abc&burn=abc&public=1")).toEqual({
      redirect: `/start?next=${encodeURIComponent("/play?room=g-abc&burn=abc&public=1")}`,
    });
    expect(resolveRoute("/ledger", false)).toEqual({ redirect: `/start?next=${encodeURIComponent("/ledger")}` });
  });
  it("safeNext accepts only same-origin relative paths", () => {
    expect(safeNext("/play?room=g-1")).toBe("/play?room=g-1");
    for (const bad of [null, "", "play", "//evil.com", "/\\evil.com", "https://evil.com", "javascript:alert(1)"]) expect(safeNext(bad)).toBeNull();
  });
});

describe("loadPage (lazy chunk failure)", () => {
  const mem = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } as unknown as Storage;
  };
  const fail = () => Promise.reject(new Error("Failed to fetch dynamically imported module"));
  const ok: Page = { mount: (el) => void el.append("ok") };

  it("first failure reloads once; second failure renders the error text", async () => {
    const storage = mem();
    const reload = vi.fn();
    expect(await loadPage(fail, { storage, reload })).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
    const page = await loadPage(fail, { storage, reload });
    expect(reload).toHaveBeenCalledTimes(1);
    const el = document.createElement("div");
    page!.mount(el);
    expect(el.textContent).toBe(LOAD_FAILED_TEXT);
    expect(LOAD_FAILED_TEXT).toBe("페이지를 불러오지 못했어요. 새로고침해 주세요");
  });
  it("a successful load clears the flag, so a later failure reloads again", async () => {
    const storage = mem();
    const reload = vi.fn();
    await loadPage(fail, { storage, reload });
    expect(await loadPage(async () => ok, { storage, reload })).toBe(ok);
    await loadPage(fail, { storage, reload });
    expect(reload).toHaveBeenCalledTimes(2);
  });
  it("no sessionStorage → error text, never a reload loop", async () => {
    const reload = vi.fn();
    const page = await loadPage(fail, { storage: null, reload });
    expect(reload).not.toHaveBeenCalled();
    expect(page).not.toBeNull();
  });
});
