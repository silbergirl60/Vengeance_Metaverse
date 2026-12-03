import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GrudgeState, GrudgeView } from "../../src/shared/types";

const navigate = vi.fn();
vi.mock("../src/ui/router", async (orig) => ({
  ...(await orig<typeof import("../src/ui/router")>()),
  navigate: (...a: unknown[]) => navigate(...a),
}));
const ledger = vi.fn();
const createGrudge = vi.fn();
vi.mock("../src/api", async (orig) => {
  const m = await orig<typeof import("../src/api")>();
  return { ...m, api: { ledger: () => ledger(), createGrudge: (b: unknown) => createGrudge(b), resolve: vi.fn(), deleteGrudge: vi.fn(), createThanks: vi.fn() } };
});

import { ApiError } from "../src/api";
import { burnModal, GRUDGE_LABEL, ledgerPage } from "../src/ui/ledger";
import { errorMessage } from "../src/ui/errors";
import { grudgeForm } from "../src/ui/write-grudge";

const g = (state: GrudgeState, id = "g1"): GrudgeView =>
  ({ id, recipient_nick: "민수", content: "약속 어김", condition: "커피", state, authorNick: "나", created_at: 0 }) as unknown as GrudgeView;
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  document.body.replaceChildren();
  navigate.mockClear();
  ledger.mockReset();
});

describe("write grudge", () => {
  it("counts graphemes and disables submit over 60", () => {
    document.body.append(grudgeForm(() => {}));
    const c = document.getElementById("g-content") as HTMLInputElement;
    const btn = document.querySelector("button[type=submit]") as HTMLButtonElement;
    c.value = "👨‍👩‍👧".repeat(10) + "가".repeat(50); // 60 graphemes
    c.dispatchEvent(new Event("input"));
    expect(document.getElementById("g-left")!.textContent).toBe("0자 남음");
    expect(btn.disabled).toBe(false);
    c.value += "가";
    c.dispatchEvent(new Event("input"));
    expect(btn.disabled).toBe(true);
  });
});

describe("ledger", () => {
  it("renders state labels for each GrudgeState", async () => {
    const all: GrudgeState[] = ["written", "delivered", "promised", "declined", "resolved"];
    ledger.mockResolvedValue({ written: all.map((s) => g(s, s)), owed: [], thanksSent: [], thanksReceived: [] });
    ledgerPage.mount(document.body);
    await tick();
    const text = document.body.textContent!;
    for (const s of all) expect(text).toContain(GRUDGE_LABEL[s]);
    expect(GRUDGE_LABEL.resolved).toBe("풀림 — 태우러 가요");
    expect(text).toContain("풀리는 조건: 커피");
    expect(text).toContain("받았음 (풀어 주기)");
    expect(text).toContain("캠프파이어에서 태우기");
  });
  it("shows empty state", async () => {
    ledger.mockResolvedValue({ written: [], owed: [], thanksSent: [], thanksReceived: [] });
    ledgerPage.mount(document.body);
    await tick();
    expect(document.querySelector(".empty")).not.toBeNull();
  });
});

describe("burn modal", () => {
  it("defaults to private and navigates to /play?burn=ID&public=0", () => {
    burnModal("abc", false);
    (document.querySelector(".modal button.pri") as HTMLButtonElement).click();
    expect(navigate).toHaveBeenCalledWith("/play?burn=abc&public=0");
  });
  it("public + together", () => {
    burnModal("abc", true);
    (document.querySelector("input[value='1']") as HTMLInputElement).checked = true;
    (document.querySelector(".modal button.pri") as HTMLButtonElement).click();
    expect(navigate).toHaveBeenCalledWith("/play?room=g-abc&burn=abc&public=1");
  });
});

describe("errors", () => {
  it("401 sends the user to /start with the current page as next", () => {
    history.replaceState(null, "", "/play?room=g-1");
    expect(errorMessage(new ApiError(401, "unauthorized"))).toBe("");
    expect(navigate).toHaveBeenCalledWith(`/start?next=${encodeURIComponent("/play?room=g-1")}`);
  });
  it("maps reason daily_limit to Korean message", () => {
    expect(errorMessage(new ApiError(429, "daily_limit"))).toBe("오늘은 그만 적어요 (하루 20개)");
    expect(errorMessage(new ApiError(429, "per_recipient_limit"))).toBe("같은 친구에게 풀리지 않은 원한이 5개예요");
    expect(errorMessage(new ApiError(400, "banned"))).toBe("그 말은 쓸 수 없어요");
    expect(errorMessage(new ApiError(500, "x"))).toBe("잠시 뒤 다시 해 주세요");
  });
});
