export const formatVisitors = (n: number): string => `지금까지 ${n.toLocaleString("ko-KR")}명이 원한을 적으러 왔다`;

/** Korean reading of a final digit takes 으로 for 영(0)/삼(3)/육(6); every other digit 로. */
const DIGIT_EURO = new Set(["0", "3", "6"]);
/**
 * `word` + 로/으로: Hangul final syllable with a 받침 other than ㄹ → 으로, otherwise 로;
 * a trailing digit by its Korean reading; anything else → 로.
 */
export function withRo(word: string): string {
  const last = word.at(-1) ?? "";
  const code = last.charCodeAt(0);
  let euro = false;
  if (code >= 0xac00 && code <= 0xd7a3) {
    const jong = (code - 0xac00) % 28;
    euro = jong !== 0 && jong !== 8;
  } else euro = DIGIT_EURO.has(last);
  return `${word}${euro ? "으로" : "로"}`;
}

/** Campfire toast for a `burned` broadcast; text/cond/nick are null for a private burn. */
export const formatBurnToast = (m: { text: string | null; cond: string | null; nick: string | null }): string =>
  m.text !== null && m.cond !== null && m.nick !== null
    ? `🔥 ${m.nick}님이 '${m.text}' 원한을 태웠습니다 (${withRo(m.cond)} 해결)`
    : "🔥 누군가 사소한 원한 하나를 태웠습니다";
