import { formatBurnToast } from "@shared/copy";
import { EMOTES, isRoomName } from "@shared/protocol";
import type { Emote } from "@shared/types";
import { api, ApiError } from "../api";
import { CampfireClient, type CampfireStatus } from "../net/campfire-client";
import { h } from "../ui/dom";
import { errorMessage } from "../ui/errors";
import type { Page } from "../ui/router";
import type { CampfireView } from "./campfire-scene";

const EMOTE_LABEL: Record<Emote, readonly [string, string]> = {
  fire: ["🔥", "불"],
  angry: ["😤", "씩씩"],
  pray: ["🙏", "빌기"],
  laugh: ["😂", "웃음"],
  cry: ["😭", "눈물"],
};
const STATUS_TEXT: Partial<Record<CampfireStatus, string>> = {
  reconnecting: "다시 연결하는 중이에요…",
  replaced: "다른 창에서 접속했어요",
  full: "이 불 앞이 가득 찼어요",
  denied: "들어갈 수 없는 불이에요",
};
const TOAST_MS = 6000;
const MAX_TOASTS = 3;

/**
 * /play — campfire. `?room=g-{id}` joins that grudge's room; `?burn={id}&public=0|1` burns once per
 * page load: automatically after the first `init` in the public room, or via the 🔥 태우기 button
 * when it came with a g-room (both parties may be gathering there first).
 */
export const playPage: Page = {
  mount(el) {
    const params = new URLSearchParams(location.search);
    const roomParam = params.get("room");
    const room = roomParam && isRoomName(roomParam) ? roomParam : undefined;
    const burnId = params.get("burn");
    const isPublic = params.get("public") === "1";

    let alive = true;
    let view: CampfireView | null = null;
    let pendingFly = false;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const client = new CampfireClient({ api });

    const count = h("p", { class: "count", role: "status" }, " ");
    const toasts = h("div", { class: "toasts", "aria-live": "polite" });
    const stage = h("div", { class: "stage" }, toasts);
    const msg = h("p", { class: "er", role: "alert" });
    const burnBtn = h("button", { class: "pri burn", type: "button", hidden: true, onclick: () => void burn() }, "🔥 태우기");
    const emoteBar = h(
      "div",
      { class: "emotes", role: "group", "aria-label": "이모트" },
      ...EMOTES.map((e) =>
        h("button", { type: "button", "aria-label": EMOTE_LABEL[e][1], onclick: () => client.emote(e) && view?.showSelfEmote(e) }, EMOTE_LABEL[e][0]),
      ),
    );
    el.classList.add("wide");
    document.body.classList.add("night");
    el.append(count, stage, msg, burnBtn, emoteBar);

    const later = (fn: () => void, ms: number) => {
      const t = setTimeout(() => {
        timers.delete(t);
        fn();
      }, ms);
      timers.add(t);
    };
    const toast = (text: string) => {
      const t = h("div", { class: "toast" }, text); // server text is only ever a text node
      toasts.append(t);
      while (toasts.childElementCount > MAX_TOASTS) toasts.firstElementChild!.remove();
      later(() => t.remove(), TOAST_MS);
    };
    const showCount = () => (count.textContent = `이 불 앞에 ${client.peers.size}명`);

    // ── burn: exactly once per page load (the guard survives reconnects) ──
    let burnState: "idle" | "busy" | "done" = burnId ? "idle" : "done";
    const dropBurnParams = () => {
      const u = new URL(location.href);
      u.searchParams.delete("burn");
      u.searchParams.delete("public");
      history.replaceState(history.state, "", u.pathname + u.search + u.hash);
    };
    async function burn(): Promise<void> {
      if (!burnId || burnState !== "idle") return;
      burnState = "busy";
      burnBtn.disabled = true;
      msg.textContent = "";
      try {
        await api.burn(burnId, isPublic, client.room ?? room);
        if (!alive) return;
        burnState = "done";
        burnBtn.hidden = true;
        dropBurnParams();
        if (view) view.flyPaper();
        else pendingFly = true; // Phaser still loading: fly once the game exists
      } catch (e) {
        if (!alive) return;
        const s = e instanceof ApiError ? e.status : 0;
        if (s === 409 || s === 403 || s === 404) {
          burnState = "done";
          burnBtn.hidden = true;
          dropBurnParams();
          msg.textContent = s === 409 ? "이미 태운 원한이에요" : "태울 수 없는 원한이에요";
        } else {
          burnState = "idle"; // e.g. network: let the user try again by hand
          burnBtn.disabled = false;
          burnBtn.hidden = false;
          msg.textContent = errorMessage(e);
        }
      }
    }
    const gRoomBurn = burnId !== null && room?.startsWith("g-") === true;
    if (gRoomBurn) burnBtn.hidden = false;

    client.on("init", () => {
      showCount();
      if (!gRoomBurn) void burn();
    });
    client.on("join", showCount);
    client.on("leave", showCount);
    client.on("burned", (m) => toast(formatBurnToast(m)));
    client.on("status", (s) => {
      if (s === "closed") return;
      msg.textContent = STATUS_TEXT[s] ?? "";
      if (s === "replaced" || s === "full" || s === "denied") count.textContent = " ";
    });
    client.connect(room);

    // Phaser lives in its own lazy chunk; the DOM above is usable while it loads.
    import("./campfire-scene").then(
      (m) => {
        if (!alive) return;
        view = m.createCampfireGame(stage, client);
        if (pendingFly) {
          pendingFly = false;
          view.flyPaper(); // the scene queues it until it has loaded and knows my position
        }
      },
      () => {
        if (alive) msg.textContent = "잠시 뒤 다시 해 주세요";
      },
    );

    return () => {
      alive = false;
      client.close();
      view?.destroy();
      view = null;
      timers.forEach(clearTimeout);
      timers.clear();
      el.classList.remove("wide");
      document.body.classList.remove("night");
    };
  },
};
