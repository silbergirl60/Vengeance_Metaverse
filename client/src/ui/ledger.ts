import type { GrudgeState, GrudgeView, ThanksState, ThanksView } from "@shared/types";
import { api, ApiError, type Ledger } from "../api";
import { h } from "./dom";
import { errorMessage } from "./errors";
import { navigate, startWithNext } from "./router";
import type { Page } from "./router";
import { shareLink } from "./share";
import { grudgeForm } from "./write-grudge";
import { thanksForm } from "./write-thanks";

export const GRUDGE_LABEL: Record<GrudgeState, string> = {
  written: "보냄",
  delivered: "친구가 봤어요",
  promised: "갚겠대요!",
  declined: "억울하대요",
  resolved: "풀림 — 태우러 가요",
  burned: "태움",
};
export const THANKS_LABEL: Record<ThanksState, string> = { sent: "보냄", locked: "잠김 🔒" };

export const burnUrl = (id: string, isPublic: boolean, together: boolean): string =>
  `/play?${together ? `room=g-${id}&` : ""}burn=${id}&public=${isPublic ? 1 : 0}`;

/** Modal asking whether to show the content at the campfire. Default: no. */
export function burnModal(id: string, together: boolean, root: HTMLElement = document.body): void {
  const name = `pub-${id}`;
  const no = h("input", { type: "radio", name, value: "0", checked: true });
  const yes = h("input", { type: "radio", name, value: "1" });
  const close = () => dlg.remove();
  const dlg = h(
    "div",
    { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": "내용도 보여 줄래?" },
    h(
      "div",
      { class: "panel" },
      h("p", {}, "내용도 보여 줄래?"),
      h("label", { class: "choice" }, no, "아니요"),
      h("label", { class: "choice" }, yes, "네"),
      h(
        "button",
        {
          class: "pri",
          type: "button",
          onclick: () => {
            close();
            navigate(burnUrl(id, (yes as HTMLInputElement).checked, together));
          },
        },
        "태우러 가기",
      ),
      h("button", { type: "button", onclick: close }, "취소"),
    ),
  );
  root.append(dlg);
}

const SHARE_TEXT = "사소한 원한이 도착했어요";

function card(g: GrudgeView, mine: boolean, reload: () => void): HTMLElement {
  const note = h("div", {});
  const btn = (label: string, cls = "") => h("button", { type: "button", class: cls }, label);
  const on = (b: HTMLElement, fn: () => void) => (b.addEventListener("click", fn), b);
  const act = (fn: () => Promise<unknown>) => () =>
    fn().then(reload, (e) => void (note.textContent = errorMessage(e)));
  const kids: HTMLElement[] = [];
  const open = g.state === "written" || g.state === "delivered" || g.state === "promised";
  if (mine) {
    if (g.state === "promised") kids.push(on(btn("받았음 (풀어 주기)", "pri"), act(() => api.resolve(g.id))));
    if (g.state === "resolved") {
      kids.push(on(btn("캠프파이어에서 태우기", "pri"), () => burnModal(g.id, false)));
      kids.push(on(btn("같이 태우러 가기"), () => burnModal(g.id, true)));
    }
    if (open) kids.push(on(btn("친구에게 다시 알리기"), () => void shareLink(note, `/g/${g.id}`, SHARE_TEXT)));
    if (open || g.state === "declined")
      kids.push(on(btn("삭제"), () => confirm("이 원한을 지울까요?") && act(() => api.deleteGrudge(g.id))()));
  } else if (g.state === "resolved") {
    kids.push(on(btn("같이 태우러 가기", "pri"), () => navigate(`/play?room=g-${g.id}`)));
  }
  return h(
    "li",
    { class: "card" },
    h("p", { class: "txt" }, mine ? `${g.recipient_nick}에게: ${g.content}` : `${g.authorNick}의 원한: ${g.content}`),
    h("p", { class: "sub txt" }, `받고 싶은 것: ${g.condition}`),
    h("p", { class: "state" }, GRUDGE_LABEL[g.state]),
    ...kids,
    note,
  );
}

function thanksCard(t: ThanksView, mine: boolean): HTMLElement {
  const note = h("div", {});
  const kids: HTMLElement[] = [];
  if (mine && t.state === "sent") {
    const b = h("button", { type: "button" }, "친구에게 다시 알리기");
    b.addEventListener("click", () => void shareLink(note, `/t/${t.id}`, "고마운 마음이 도착했어요"));
    kids.push(b);
  }
  return h(
    "li",
    { class: "card" },
    h("p", { class: "txt" }, mine ? `${t.recipient_nick}에게: ${t.content}` : `${t.authorNick}의 감사: ${t.content}`),
    mine ? h("p", { class: "state" }, THANKS_LABEL[t.state]) : null,
    ...kids,
    note,
  );
}

const TABS = [
  ["written", "내가 적은 원한", "아직 적은 원한이 없어요. 사소한 서운함부터 적어 보세요."],
  ["owed", "갚을 원한", "갚을 원한이 없어요. 마음이 가벼워요."],
  ["sent", "보낸 감사", "아직 보낸 감사가 없어요."],
  ["received", "받은 감사", "아직 받은 감사가 없어요."],
] as const;
type Tab = (typeof TABS)[number][0];

export const ledgerPage: Page = {
  mount(el) {
    let tab: Tab = "written";
    let data: Ledger | null = null;
    let failed = false;
    const tabs = h("div", { role: "tablist", class: "tabs" });
    const compose = h("div", { class: "compose" });
    const share = h("div", { class: "share" });
    const list = h("ul", { class: "cards" });
    el.append(
      h("div", { class: "row" }, h("button", { class: "pri", type: "button", onclick: () => openForm("grudge") }, "원한 적기"), h("button", { type: "button", onclick: () => openForm("thanks") }, "감사 적기")),
      compose,
      share,
      tabs,
      list,
    );

    function openForm(kind: "grudge" | "thanks") {
      const saved = (r: { link: string }) => {
        compose.replaceChildren();
        tab = kind === "grudge" ? "written" : "sent";
        void shareLink(share, r.link, kind === "grudge" ? SHARE_TEXT : "고마운 마음이 도착했어요");
        load();
      };
      compose.replaceChildren(kind === "grudge" ? grudgeForm(saved) : thanksForm(saved));
    }

    function draw() {
      tabs.replaceChildren(
        ...TABS.map(([k, label]) => {
          const b = h("button", { type: "button", role: "tab", "aria-selected": String(k === tab) }, label);
          b.addEventListener("click", () => ((tab = k), draw()));
          return b;
        }),
      );
      if (failed) return void list.replaceChildren(h("li", {}, "장부를 불러오지 못했어요"));
      if (!data) return void list.replaceChildren(h("li", {}, "불러오는 중…"));
      const rows: HTMLElement[] =
        tab === "written" ? data.written.map((g) => card(g, true, load))
        : tab === "owed" ? data.owed.map((g) => card(g, false, load))
        : tab === "sent" ? data.thanksSent.map((t) => thanksCard(t, true))
        : data.thanksReceived.map((t) => thanksCard(t, false));
      list.replaceChildren(...(rows.length ? rows : [h("li", { class: "sub empty" }, TABS.find((t) => t[0] === tab)![2])]));
    }

    function load() {
      api.ledger().then(
        (l) => ((data = l), (failed = false), draw()),
        (e) => {
          if (e instanceof ApiError && e.status === 401) return navigate(startWithNext(location.pathname + location.search));
          failed = true;
          draw();
        },
      );
    }
    draw();
    load();
  },
};
