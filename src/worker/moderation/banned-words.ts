// Operator-edited lists; redeploy to apply.

// STRONG: long/unambiguous. Matched as substrings of normalizeForFilter output
// (NFKC, lowercase, whitespace/punctuation/digits removed).
export const BANNED_WORDS: string[] = [
  "개새끼", "개새키", "개세끼", "장애인새끼", "씹물", "씹발",
  "한남충", "김치녀", "된장녀", "맘충", "틀딱", "짱깨", "쪽바리", "니그로", "전라디언",
  "섹스", "강간", "딸딸이", "creampie", "porn",
];

// WEAK: short, could appear inside ordinary words ("이시 발견"). Matched as a whole
// word: separators (space/punct/digits) may be inserted between letters to evade,
// but the match may not be glued to neighbouring Hangul syllables (a few
// common suffixes are allowed).
export const BANNED_WEAK_WORDS: string[] = [
  "시발", "씨발", "시바", "씨바", "시팔", "씨팔", "ㅅㅂ", "ㅆㅂ", "ㅂㅅ",
  "병신", "븅신", "좆", "존나", "지랄", "썅", "쌍년", "쌍놈", "미친놈", "미친년",
];
export const WEAK_SUFFIXES = ["놈", "년", "아", "이", "롬", "새끼"];

// Tested against NFKC text without stripping (normalization removes digits/separators).
export const PII_PATTERNS: RegExp[] = [
  // Korean mobile numbers, with or without separators
  /01[016789][\s.\-_]?\d{3,4}[\s.\-_]?\d{4}/,
  // Road-name address: "테헤란로 123", "...길 12-3". Not "으로" (instrumental) and
  // not amounts/counts ("커피로 5000원", "선물로 3만원", "컵으로 2잔").
  /[가-힣]{2,}(?:대로|(?<!으)로|길)\s?\d{1,4}(?:-\d{1,4})?(?![\d원만천백억번개명시분초회년월일등위잔벌곳권병장배달알마리대살세점])/,
  // Apartment unit: "101동 1203호"
  /\d{1,4}\s?동\s?\d{1,4}\s?호/,
];
