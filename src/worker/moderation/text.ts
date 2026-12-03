import { MAX_NICK_LEN } from "../../shared/limits";
import { BANNED_WEAK_WORDS, BANNED_WORDS, PII_PATTERNS, WEAK_SUFFIXES } from "./banned-words";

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

const SEP = "[\\s\\p{P}\\p{S}\\p{N}_\\u200b-\\u200d\\ufeff]*";
const WEAK_RES = BANNED_WEAK_WORDS.map(
  (w) =>
    new RegExp(
      `(?<![가-힣])${[...w].join(SEP)}(?:${WEAK_SUFFIXES.join("|")})?(?![가-힣])`,
      "u",
    ),
);

export function containsBanned(s: string): boolean {
  const t = s.normalize("NFKC");
  if (PII_PATTERNS.some((re) => re.test(t))) return true;
  const n = normalizeForFilter(t);
  if (NORMALIZED_BANNED.some((w) => n.includes(w))) return true;
  const lower = t.toLowerCase();
  return WEAK_RES.some((re) => re.test(lower));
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
