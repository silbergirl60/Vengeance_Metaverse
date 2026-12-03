import { h } from "./dom";

/** Share an in-app link. Native sheet → clipboard + hint → selectable input. */
export async function shareLink(host: HTMLElement, link: string, text: string): Promise<"shared" | "copied" | "manual"> {
  const url = location.origin + link;
  host.replaceChildren();
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title: "사소한 원한의 서", text, url });
      return "shared";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "shared"; // user closed the sheet
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    host.append(h("p", { class: "sub", role: "status" }, "카톡에 붙여 넣어 보내세요"));
    return "copied";
  } catch {
    const input = h("input", { type: "text", readonly: true, value: url, "aria-label": "링크" });
    host.append(h("p", { class: "sub", role: "status" }, "링크를 길게 눌러 복사해 보내세요"), input);
    input.focus();
    input.select();
    return "manual";
  }
}
