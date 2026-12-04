import { MAX_COND_LEN, MAX_GRUDGE_LEN, MAX_NICK_LEN } from "@shared/limits";
import { graphemeLength } from "@shared/text";
import { api } from "../api";
import { h } from "./dom";
import { errorMessage } from "./errors";

export function grudgeForm(onSaved: (r: { link: string }) => void): HTMLElement {
  const nick = h("input", { type: "text", id: "g-nick", autocomplete: "off" });
  const content = h("input", { type: "text", id: "g-content", autocomplete: "off" });
  const cond = h("input", { type: "text", id: "g-cond", autocomplete: "off", placeholder: "커피 한 잔이면 맘이 풀릴 듯" });
  const left = h("span", { class: "sub", id: "g-left" });
  const er = h("p", { class: "er", role: "alert" });
  const submit = h("button", { class: "pri", type: "submit" }, "적어 두기");

  const refresh = () => {
    const c = graphemeLength(content.value.trim());
    left.textContent = `${MAX_GRUDGE_LEN - c}자 남음`;
    const over = c > MAX_GRUDGE_LEN || graphemeLength(cond.value.trim()) > MAX_COND_LEN || graphemeLength(nick.value.trim()) > MAX_NICK_LEN;
    submit.toggleAttribute("disabled", over);
  };
  for (const i of [nick, content, cond]) i.addEventListener("input", refresh);
  refresh();

  const form = h(
    "form",
    {
      class: "panel",
      onsubmit: (e) => {
        e.preventDefault();
        submit.setAttribute("disabled", "");
        er.textContent = "";
        api.createGrudge({ recipientNick: nick.value.trim(), content: content.value.trim(), condition: cond.value.trim() }).then(
          (r) => onSaved(r),
          (err) => {
            er.textContent = errorMessage(err);
            refresh();
          },
        );
      },
    },
    h("p", { class: "h" }, "사소한 원한 하나 적기"),
    h("label", { for: "g-nick" }, "누구에게?"),
    nick,
    h("label", { for: "g-content" }, "무슨 일?"),
    content,
    left,
    h("label", { for: "g-cond" }, "뭘 받으면 풀릴까?"),
    cond,
    er,
    submit,
  );
  return form;
}
