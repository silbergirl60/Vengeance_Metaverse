export const formatVisitors = (n: number): string => `지금까지 ${n.toLocaleString("ko-KR")}명이 원한을 적으러 왔다`;
/** Campfire toast for a `burned` broadcast; text/cond/nick are null for a private burn. */
export const formatBurnToast = (m: { text: string | null; cond: string | null; nick: string | null }): string =>
  m.text !== null && m.cond !== null && m.nick !== null
    ? `🔥 ${m.nick}님이 '${m.text}' 원한을 태웠습니다 (${m.cond}로 해결)`
    : "🔥 누군가 사소한 원한 하나를 태웠습니다";
