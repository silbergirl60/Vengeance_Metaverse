import type { HanbokColor, Species } from "@shared/types";
import { api, ApiError } from "../api";
import { drawSpeciesPreview } from "../game/sprite-preview";
import { identity } from "../identity";
import { h } from "./dom";
import { safeNext, type Page } from "./router";

export const COLORS: ReadonlyArray<readonly [HanbokColor, string, string]> = [
  ["dahong", "다홍", "#D94A3D"],
  ["jjok", "쪽빛", "#2F4F8F"],
  ["songhwa", "송화", "#E8C547"],
  ["yeondu", "연두", "#8DBF5A"],
  ["bunhong", "분홍", "#E79BB0"],
];
const SPECIES: ReadonlyArray<readonly [Species, string, string]> = [
  ["bird", "새", "🐦"],
  ["mouse", "쥐", "🐭"],
];

export const NICK_HINT = "별명은 12자까지";
export const NICK_TOO_LONG = "별명은 12자까지예요";

const errText = (e: unknown, fallback: string): string =>
  e instanceof ApiError && e.status === 0 ? "연결이 끊겼어요" : e instanceof ApiError && e.status === 429 ? "오늘은 더 만들 수 없어요" : fallback;

function radios(name: string, items: ReadonlyArray<readonly [string, string, string]>, preview: (v: string) => void, kind: "sp" | "co") {
  const box = h("div", { class: "choices" });
  items.forEach(([v, label, extra], i) => {
    const input = h("input", { type: "radio", name, value: v, ...(i === 0 ? { checked: true } : {}), onchange: () => preview(v) });
    const mark = kind === "co" ? h("span", { class: "sw", style: `background:${extra}` }) : h("span", { class: "emoji" }, extra);
    box.append(h("label", { class: "choice" }, input, mark, ` ${label}`));
  });
  return box;
}

function recoveryScreen(code: string, done: () => void): HTMLElement {
  const copy = h("button", { type: "button", onclick: () => {
    const ok = () => void (copy.textContent = "복사했어요");
    if (navigator.clipboard) navigator.clipboard.writeText(code).then(ok, () => {});
  } }, "복사");
  return h("section", { class: "panel" },
    h("p", { class: "h" }, "복구 코드를 적어 두세요"),
    h("p", {}, "이 코드를 적어 두면 다른 폰에서도 장부를 이어 쓸 수 있어요"),
    h("code", { class: "code" }, code),
    copy,
    !identity.persisted && h("p", { class: "warn", role: "alert" }, "이 브라우저는 장부를 기억하지 못할 수 있어요. 복구 코드를 꼭 저장하세요"),
    h("button", { class: "pri", type: "button", onclick: done }, "적어 뒀어요"),
  );
}

function recoverForm(back: () => void, done: () => void): HTMLElement {
  const err = h("p", { class: "er", role: "alert" });
  const input = h("input", { type: "text", name: "code", autocomplete: "off", required: true });
  return h("form", { class: "panel", onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = "";
    try {
      const r = await api.recover(input.value.trim());
      identity.set(r.deviceKey);
      done();
    } catch (x) {
      err.textContent = x instanceof ApiError && x.status === 404 ? "복구 코드를 찾을 수 없어요" : errText(x, "잠시 뒤 다시 눌러 주세요");
    }
  } },
    h("p", { class: "h" }, "복구 코드로 이어하기"),
    h("label", {}, "복구 코드 ", input), err,
    h("button", { class: "pri", type: "submit" }, "이어하기"),
    h("button", { type: "button", class: "sub", onclick: back }, "새로 시작하기"),
  );
}

/** Title block above the name-tag form: outlined title, nav sticker, animated campfire sprite. */
export function hero(): HTMLElement {
  return h("div", { class: "hero" },
    h("h1", { class: "title" }, "사소한 원한의 서"),
    h("p", { class: "sticker" }, "서고 · 캠프파이어 · 감사의 난간"),
    h("div", { class: "fire", role: "img", "aria-label": "모닥불" }),
  );
}

export function onboardingPage(go: (p: string) => void): Page {
  return {
    mount(el) {
      // Back to where a redirect sent us from (/start?next=…), else the ledger.
      const finish = () => go(safeNext(new URLSearchParams(location.search).get("next")) ?? "/ledger");
      const showCreate = () => {
        const err = h("p", { class: "er", role: "alert" });
        const nick = h("input", { type: "text", name: "n", maxlength: "24", required: true });
        const pv = h("canvas", { class: "preview", width: "32", height: "32", "aria-hidden": "true" });
        let sp: string = "bird", co: string = "dahong";
        const paint = () => void drawSpeciesPreview(pv, sp as Species, co as HanbokColor);
        paint();
        const form = h("form", { class: "panel", onsubmit: async (e) => {
          e.preventDefault();
          err.textContent = "";
          try {
            const r = await api.createUser({ nickname: nick.value.trim(), species: sp, color: co });
            identity.set(r.deviceKey);
            el.replaceChildren(recoveryScreen(r.recoveryCode, finish));
          } catch (x) {
            err.textContent =
              x instanceof ApiError && x.status === 400 && x.reason === "too_long" ? NICK_TOO_LONG : errText(x, "별명을 다시 확인해 주세요");
          }
        } },
          h("p", { class: "h" }, "먼저 이름표부터 달아 주세요"),
          h("label", {}, "별명 ", nick),
          h("p", { class: "sub hint" }, NICK_HINT),
          pv,
          radios("s", SPECIES, (v) => { sp = v; paint(); }, "sp"),
          h("label", {}, "한복 색"),
          radios("c", COLORS, (v) => { co = v; paint(); }, "co"),
          err,
          h("button", { class: "pri", type: "submit" }, "시작하기"),
          h("a", { href: "#", class: "sub", onclick: (e) => { e.preventDefault(); el.replaceChildren(recoverForm(showCreate, finish)); } }, "복구 코드로 이어하기"),
        );
        el.replaceChildren(hero(), form);
      };
      showCreate();
    },
  };
}
