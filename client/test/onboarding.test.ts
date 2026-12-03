import { beforeEach, describe, expect, it, vi } from "vitest";

const createUser = vi.fn();
const recover = vi.fn();
vi.mock("../src/api", async (orig) => {
  const m = await orig<typeof import("../src/api")>();
  return { ...m, api: { createUser: (b: unknown) => createUser(b), recover: (c: string) => recover(c) } };
});
vi.mock("../src/game/sprite-preview", () => ({ drawSpeciesPreview: async () => false }));

import { ApiError } from "../src/api";
import { NICK_HINT, NICK_TOO_LONG, onboardingPage } from "../src/ui/onboarding";

const tick = () => new Promise((r) => setTimeout(r, 0));
const submit = (f: HTMLFormElement) => f.dispatchEvent(new Event("submit", { cancelable: true }));

beforeEach(() => {
  document.body.replaceChildren();
  createUser.mockReset();
  recover.mockReset();
  localStorage.clear();
});

describe("onboarding", () => {
  it("shows the nickname hint with a soft maxlength of 24", () => {
    onboardingPage(() => {}).mount(document.body);
    expect(document.body.textContent).toContain(NICK_HINT);
    expect(NICK_HINT).toBe("별명은 12자까지");
    expect(document.querySelector("input[name=n]")!.getAttribute("maxlength")).toBe("24");
  });

  it("maps 400 too_long to 별명은 12자까지예요", async () => {
    createUser.mockRejectedValue(new ApiError(400, "too_long"));
    onboardingPage(() => {}).mount(document.body);
    (document.querySelector("input[name=n]") as HTMLInputElement).value = "가".repeat(13);
    submit(document.querySelector("form")!);
    await tick();
    expect(document.querySelector(".er")!.textContent).toBe(NICK_TOO_LONG);
    expect(NICK_TOO_LONG).toBe("별명은 12자까지예요");
  });

  it("after create, goes to the safe `next` from the query", async () => {
    history.replaceState(null, "", `/start?next=${encodeURIComponent("/play?room=g-abc")}`);
    createUser.mockResolvedValue({ user: {}, deviceKey: "k1", recoveryCode: "AAAA-BBBB-CCCC" });
    const go = vi.fn();
    onboardingPage(go).mount(document.body);
    (document.querySelector("input[name=n]") as HTMLInputElement).value = "토끼";
    submit(document.querySelector("form")!);
    await tick();
    [...document.querySelectorAll("button")].find((b) => b.textContent === "적어 뒀어요")!.click();
    expect(go).toHaveBeenCalledWith("/play?room=g-abc");
  });

  it("after recover, goes to `next`; an unsafe next falls back to /ledger", async () => {
    recover.mockResolvedValue({ user: {}, deviceKey: "k2" });
    for (const [next, want] of [["/wall", "/wall"], ["//evil.com", "/ledger"]] as const) {
      history.replaceState(null, "", `/start?next=${encodeURIComponent(next)}`);
      const go = vi.fn();
      onboardingPage(go).mount(document.body);
      (document.querySelector("a.sub") as HTMLAnchorElement).click();
      (document.querySelector("input[name=code]") as HTMLInputElement).value = "AAAA-BBBB-CCCC";
      submit(document.querySelector("form")!);
      await tick();
      expect(go).toHaveBeenCalledWith(want);
    }
  });
});
