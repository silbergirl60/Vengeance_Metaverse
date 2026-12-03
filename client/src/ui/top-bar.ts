import { formatVisitors } from "@shared/copy";
import { api } from "../api";
import { h } from "./dom";

const NAV: ReadonlyArray<readonly [string, string]> = [
  ["/ledger", "서고"],
  ["/play", "캠프파이어"],
  ["/wall", "감사의 난간"],
];

export function mountTopBar(el: HTMLElement): () => void {
  const count = h("div", { class: "bar", role: "status" }, " ");
  const nav = h("nav", { class: "nav" });
  NAV.forEach(([href, label], i) => {
    if (i) nav.append(" · ");
    nav.append(h("a", { href, "data-link": true }, label));
  });
  el.replaceChildren(count, nav);
  const tick = () =>
    api.visitors().then(
      (v) => void (count.textContent = formatVisitors(v.total)),
      () => {}, // keep the last number on failure
    );
  void tick();
  const t = setInterval(tick, 30_000);
  return () => clearInterval(t);
}
