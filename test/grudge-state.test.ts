import { it, expect, describe } from "vitest";
import { transition, roleOf } from "../src/worker/grudges/state";
import type { Grudge, GrudgeState } from "../src/shared/types";

const g = (state: GrudgeState): Grudge => ({
  id: "g1", author_id: "a", recipient_nick: "b", recipient_id: null, content: "c", condition: "d",
  state, burn_public: null, hidden: 0, created_at: 0, updated_at: 0, burned_at: null,
});

describe("roleOf", () => {
  it("classifies", () => {
    expect(roleOf({ author_id: "a", recipient_id: null }, null)).toBe("anon");
    expect(roleOf({ author_id: "a", recipient_id: null }, "a")).toBe("author");
    expect(roleOf({ author_id: "a", recipient_id: null }, "x")).toBe("recipient");
    expect(roleOf({ author_id: "a", recipient_id: "r" }, "r")).toBe("recipient");
    expect(roleOf({ author_id: "a", recipient_id: "r" }, "x")).toBe("stranger");
  });
});

describe("transition allowed", () => {
  it("open written -> delivered", () => {
    expect(transition(g("written"), "open", "recipient")).toEqual({ ok: true, next: "delivered", bindRecipient: false });
  });
  it("open elsewhere keeps state", () => {
    for (const s of ["delivered", "promised", "declined", "resolved", "burned"] as const)
      expect(transition(g(s), "open", "recipient")).toEqual({ ok: true, next: s, bindRecipient: false });
  });
  it("accept", () => {
    for (const s of ["written", "delivered"] as const)
      expect(transition(g(s), "accept", "recipient")).toEqual({ ok: true, next: "promised", bindRecipient: true });
  });
  it("decline", () => {
    for (const s of ["written", "delivered"] as const)
      expect(transition(g(s), "decline", "recipient")).toEqual({ ok: true, next: "declined", bindRecipient: true });
  });
  it("resolve", () => {
    expect(transition(g("promised"), "resolve", "author")).toEqual({ ok: true, next: "resolved", bindRecipient: false });
  });
  it("burn", () => {
    expect(transition(g("resolved"), "burn", "author")).toEqual({ ok: true, next: "burned", bindRecipient: false });
  });
  it("delete any but burned (state unchanged; caller deletes row)", () => {
    for (const s of ["written", "delivered", "promised", "declined", "resolved"] as const)
      expect(transition(g(s), "delete", "author")).toEqual({ ok: true, next: s, bindRecipient: false });
  });
});

describe("transition forbidden", () => {
  it("cases", () => {
    expect(transition(g("written"), "accept", "author")).toEqual({ ok: false, status: 403 });
    expect(transition(g("written"), "open", "author").ok).toBe(false);
    expect(transition(g("promised"), "accept", "stranger")).toEqual({ ok: false, status: 403 });
    expect(transition(g("promised"), "burn", "author")).toEqual({ ok: false, status: 409 });
    expect(transition(g("declined"), "resolve", "author")).toEqual({ ok: false, status: 409 });
    expect(transition(g("promised"), "resolve", "recipient")).toEqual({ ok: false, status: 403 });
    expect(transition(g("burned"), "delete", "author")).toEqual({ ok: false, status: 409 });
    expect(transition(g("promised"), "accept", "recipient")).toEqual({ ok: false, status: 409 });
    expect(transition(g("promised"), "open", "stranger")).toEqual({ ok: false, status: 403 });
    expect(transition(g("written"), "delete", "recipient")).toEqual({ ok: false, status: 403 });
  });
});
