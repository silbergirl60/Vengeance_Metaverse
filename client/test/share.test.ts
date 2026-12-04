import { afterEach, describe, expect, it, vi } from "vitest";
import { shareLink } from "../src/ui/share";

const host = () => document.body.appendChild(document.createElement("div"));
const status = (el: HTMLElement) => el.querySelector('[role="status"]')?.textContent ?? "";

describe("shareLink card", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  });

  it("always shows the full link without opening anything on its own", () => {
    const share = vi.fn();
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    const el = host();
    shareLink(el, "/g/abc", "원한이 도착했어요");
    const input = el.querySelector("input") as HTMLInputElement;
    expect(input.readOnly).toBe(true);
    expect(input.value).toBe(location.origin + "/g/abc");
    expect(share).not.toHaveBeenCalled();
    expect(el.textContent).toContain("친구에게 이 링크를 보내 주세요");
  });

  it("copy button writes the link to the clipboard and says so", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const el = host();
    shareLink(el, "/g/abc", "t");
    (el.querySelector('[data-act="copy"]') as HTMLButtonElement).click();
    await Promise.resolve();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith(location.origin + "/g/abc");
    expect(status(el)).toBe("복사했어요! 카톡이나 메시지에 붙여 넣어 보내세요");
  });

  it("copy falls back to selecting the link when the clipboard is blocked", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockRejectedValue(new Error("no")) }, configurable: true });
    const el = host();
    shareLink(el, "/g/abc", "t");
    (el.querySelector('[data-act="copy"]') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));
    expect(status(el)).toBe("링크를 길게 눌러 복사해 보내세요");
    expect(document.activeElement).toBe(el.querySelector("input"));
  });

  it("share button appears only when the browser can share, and shares on tap", async () => {
    const el1 = host();
    shareLink(el1, "/g/abc", "t");
    expect(el1.querySelector('[data-act="share"]')).toBeNull();

    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    const el2 = host();
    shareLink(el2, "/t/xyz", "고마운 마음이 도착했어요");
    (el2.querySelector('[data-act="share"]') as HTMLButtonElement).click();
    expect(share).toHaveBeenCalledWith({ title: "사소한 원한의 서", text: "고마운 마음이 도착했어요", url: location.origin + "/t/xyz" });
  });
});
