import { h } from "./dom";

/**
 * Show a share card for an in-app link: the full URL (selectable), a copy button, and — where the
 * browser has a share sheet — a share button. Nothing opens on its own: share sheets and the
 * clipboard need a fresh tap, which an async save has already used up.
 */
export function shareLink(host: HTMLElement, link: string, text: string): void {
  const url = location.origin + link;
  const status = h("p", { class: "sub", role: "status" });
  const input = h("input", { type: "text", readonly: true, value: url, "aria-label": "보낼 링크" });
  input.addEventListener("focus", () => input.select());

  const copy = h("button", { class: "pri", type: "button", "data-act": "copy" }, "링크 복사");
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(url);
      status.textContent = "복사했어요! 카톡이나 메시지에 붙여 넣어 보내세요";
    } catch {
      status.textContent = "링크를 길게 눌러 복사해 보내세요";
      input.focus();
      input.select();
    }
  });

  const buttons: HTMLElement[] = [copy];
  if (typeof navigator.share === "function") {
    const share = h("button", { type: "button", "data-act": "share" }, "카톡·메시지로 보내기");
    share.addEventListener("click", () => {
      navigator.share({ title: "사소한 원한의 서", text, url }).catch(() => {}); // closed sheet is fine
    });
    buttons.push(share);
  }

  host.replaceChildren(
    h("div", { class: "share-card" }, h("p", {}, "친구에게 이 링크를 보내 주세요"), input, h("div", { class: "row" }, ...buttons), status),
  );
}
