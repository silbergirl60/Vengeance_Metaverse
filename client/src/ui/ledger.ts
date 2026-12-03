import { api, ApiError } from "../api";
import { navigate } from "./router";
import { h } from "./dom";
import type { Page } from "./router";

/** Minimal 서고 placeholder; the full ledger UI lands in a later task. */
export const ledgerPage: Page = {
  mount(el) {
    const box = h("section", { class: "panel" }, "불러오는 중…");
    el.append(box);
    api.ledger().then(
      (l) => {
        box.replaceChildren(h("p", {}, `쓴 원한 ${l.written.length}건 · 받은 약속 ${l.owed.length}건`));
        for (const g of l.written) box.append(h("p", { class: "txt" }, `${g.recipient_nick}에게: ${g.content}`));
      },
      (e) => {
        if (e instanceof ApiError && e.status === 401) navigate("/start", true);
        else box.textContent = "장부를 불러오지 못했어요";
      },
    );
  },
};
