import { MAX_NICK_LEN } from "../../shared/limits";
import { BANNED_WORDS, PII_PATTERNS } from "./banned-words";

const segmenter = new Intl.Segmenter("ko", { granularity: "grapheme" });

export function graphemeLength(s: string): number {
  let n = 0;
  for (const _ of segmenter.segment(s)) n++;
  return n;
}

export function normalizeForFilter(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}\p{N}_​-‍﻿]+/gu, "");
}

const NORMALIZED_BANNED = BANNED_WORDS.map(normalizeForFilter).filter(Boolean);

export function containsBanned(s: string): boolean {
  if (PII_PATTERNS.some((re) => re.test(s.normalize("NFKC")))) return true;
  const n = normalizeForFilter(s);
  return NORMALIZED_BANNED.some((w) => n.includes(w));
}

export type TextResult = { ok: true; value: string } | { ok: false; reason: "empty" | "too_long" | "banned" };

export function validateText(s: string, max: number): TextResult {
  const value = s.replace(/[\r\n]+/g, " ").trim();
  if (!value) return { ok: false, reason: "empty" };
  if (graphemeLength(value) > max) return { ok: false, reason: "too_long" };
  if (containsBanned(value)) return { ok: false, reason: "banned" };
  return { ok: true, value };
}

export function validateNickname(s: string): TextResult {
  return validateText(s, MAX_NICK_LEN);
}
