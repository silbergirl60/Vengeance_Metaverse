import { describe, expect, it } from "vitest";
import { resolveRoute } from "../src/ui/router";

describe("resolveRoute", () => {
  it("/ → /ledger with identity, /start without", () => {
    expect(resolveRoute("/", true)).toEqual({ redirect: "/ledger" });
    expect(resolveRoute("/", false)).toEqual({ redirect: "/start" });
  });
  it("identity-only routes redirect to /start when missing", () => {
    for (const p of ["/ledger", "/play", "/wall"]) {
      expect(resolveRoute(p, false)).toEqual({ redirect: "/start" });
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
