import { ApiError } from "../api";
import { navigate, startWithNext } from "./router";

const MESSAGES: Record<string, string> = {
  daily_limit: "오늘은 원한을 그만 적어요 (하루 20개)",
  per_recipient_limit: "같은 친구에게 풀리지 않은 원한이 5개예요",
  too_long: "너무 길어요",
  banned: "그 말은 쓸 수 없어요",
  empty: "내용을 적어 주세요",
};

/** Korean message for an API failure; 401 sends the user to /start. */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 401) {
      navigate(startWithNext(location.pathname + location.search));
      return "";
    }
    const m = MESSAGES[e.reason];
    if (m) return m;
  }
  return "잠시 뒤 다시 해 주세요";
}
