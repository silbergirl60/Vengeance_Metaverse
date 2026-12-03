import { api, type WallLock } from "../api";
import { h } from "../ui/dom";
import { errorMessage } from "../ui/errors";
import type { Page } from "../ui/router";
import type { WallView } from "./wall-scene";

const RETRY_MS = 3000;

/** /wall — 감사의 난간: a horizontally scrolling railing of locked thanks (Phaser in a lazy chunk). */
export const wallPage: Page = {
  mount(el) {
    let alive = true;
    let view: WallView | null = null;
    let loaded = 0;
    let next: number | null | undefined; // undefined: first page not requested yet
    let loading = false;
    let blockedUntil = 0;
    let pending: WallLock[] = [];

    const count = h("p", { class: "count", role: "status" }, " ");
    const empty = h("p", { class: "count", hidden: true }, "아직 잠긴 자물쇠가 없어요");
    const msg = h("p", { class: "er", role: "alert" });
    const stage = h("div", { class: "stage" });
    el.classList.add("wide");
    el.append(count, stage, empty, msg);

    const deliver = (locks: WallLock[]) => {
      loaded += locks.length;
      count.textContent = `자물쇠 ${loaded}개`;
      empty.hidden = loaded > 0;
      if (view) view.append(locks);
      else pending.push(...locks); // Phaser still loading
    };

    async function loadMore(): Promise<void> {
      if (loading || next === null || Date.now() < blockedUntil) return;
      loading = true;
      msg.textContent = "";
      try {
        const r = await api.wall(next);
        if (!alive) return;
        next = r.next;
        deliver(r.locks);
      } catch (e) {
        if (!alive) return;
        blockedUntil = Date.now() + RETRY_MS;
        msg.textContent = errorMessage(e);
      } finally {
        loading = false;
      }
    }
    void loadMore();

    import("./wall-scene").then(
      (m) => {
        if (!alive) return;
        view = m.createWallGame(stage, { onNearEnd: () => void loadMore() });
        if (pending.length) view.append(pending.splice(0));
        // Highlight mine; a failing ledger (e.g. 401) just means no highlight.
        api.ledger().then(
          (l) => alive && view?.setMine([...l.thanksSent, ...l.thanksReceived].map((t) => t.id)),
          () => undefined,
        );
      },
      () => {
        if (alive) msg.textContent = "잠시 뒤 다시 해 주세요";
      },
    );

    return () => {
      alive = false;
      view?.destroy();
      view = null;
      pending = [];
      el.classList.remove("wide");
    };
  },
};
