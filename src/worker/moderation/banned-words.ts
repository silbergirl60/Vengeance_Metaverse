// Operator-edited list; redeploy to apply. Words are matched after normalizeForFilter
// (NFKC, lowercase, whitespace/punctuation/digits removed), so write them plain.
export const BANNED_WORDS: string[] = [
  // 욕설
  "시발", "씨발", "씹발", "시바", "씨바", "ㅅㅂ", "ㅆㅂ",
  "병신", "븅신", "ㅂㅅ",
  "개새끼", "개새키", "개세끼", 
  "좆", "존나", "지랄", "염병", "닥쳐",
  "미친놈", "미친년", "썅", "쌍년", "쌍놈",
  // 혐오
  "한남충", "김치녀", "된장녀", "맘충", "틀딱", "장애인새끼", "짱깨", "쪽바리", "니그로", "전라디언",
  // 성적 표현
  "섹스", "보지", "자지", "강간", "야동", "딸딸이", "씹물", "creampie", "porn",
];

// Tested against the un-normalized text (normalization strips digits and separators).
export const PII_PATTERNS: RegExp[] = [
  // Korean mobile numbers, with or without separators
  /01[016789][\s.\-_]?\d{3,4}[\s.\-_]?\d{4}/,
  // Road-name address: "...로 123", "...길 12-3" (not "머리로 1번")
  /[가-힣]{1,}(?:대로|로|길)\s?\d{1,4}(?:-\d{1,4})?(?![\d번개명시분초회년월일등위])/,
  // Apartment unit: "101동 1203호"
  /\d{1,4}\s?동\s?\d{1,4}\s?호/,
];
