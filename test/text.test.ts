import { describe, expect, it } from "vitest";
import {
  containsBanned,
  graphemeLength,
  normalizeForFilter,
  validateNickname,
  validateText,
} from "../src/worker/moderation/text";

describe("text rules", () => {
  it("counts graphemes", () => {
    expect(graphemeLength("머리끈👩‍👩‍👧")).toBe(4);
  });
  it("validates length/empty/newlines", () => {
    expect(validateText("a".repeat(61), 60)).toEqual({ ok: false, reason: "too_long" });
    expect(validateText("a".repeat(60), 60)).toEqual({ ok: true, value: "a".repeat(60) });
    expect(validateText("   ", 60)).toEqual({ ok: false, reason: "empty" });
    expect(validateText("줄\n바꿈", 60)).toEqual({ ok: true, value: "줄 바꿈" });
    expect(validateText("  앞뒤  ", 60)).toEqual({ ok: true, value: "앞뒤" });
    expect(validateText("씨발", 60)).toEqual({ ok: false, reason: "banned" });
  });
  it("validates nickname with 12 limit", () => {
    expect(validateNickname("가".repeat(12)).ok).toBe(true);
    expect(validateNickname("가".repeat(13))).toEqual({ ok: false, reason: "too_long" });
  });
  it("normalizes", () => {
    expect(normalizeForFilter("시 1 발!")).toBe("시발");
    expect(normalizeForFilter("ＡＢ c")).toBe("abc");
  });
  it("detects banned words and evasions", () => {
    expect(containsBanned("시 1 발")).toBe(true);
    expect(containsBanned("씨.발")).toBe(true);
    expect(containsBanned("개 새 끼")).toBe(true);
    expect(containsBanned("병신")).toBe(true);
  });
  it("detects PII", () => {
    expect(containsBanned("010-1234-5678")).toBe(true);
    expect(containsBanned("01012345678")).toBe(true);
    expect(containsBanned("010 1234 5678")).toBe(true);
    expect(containsBanned("테헤란로 123")).toBe(true);
    expect(containsBanned("101동 1203호")).toBe(true);
  });
  it("allows ordinary text", () => {
    expect(containsBanned("머리끈 빌려줬는데 안 갚음")).toBe(false);
    expect(containsBanned("점심 3번 샀는데 모른 척함")).toBe(false);
    expect(containsBanned("머리로 1번 생각함")).toBe(false);
  });
});
