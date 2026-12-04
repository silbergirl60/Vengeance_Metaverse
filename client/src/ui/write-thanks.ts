import { MAX_NICK_LEN, MAX_THANKS_LEN } from "@shared/limits";
import { graphemeLength } from "@shared/text";
import { api } from "../api";
import { h } from "./dom";
import { errorMessage } from "./errors";

export function thanksForm(onSaved: (r: { link: string }) => void): HTMLElement {
  const nick = h("input", { type: "text", id: "t-nick", autocomplete: "off" });
  const content = h("input", { type: "text", id: "t-content", autocomplete: "off" });
  const pub = h("input", { type: "checkbox", id: "t-public" });
  const left = h("span", { class: "sub", id: "t-left" });
  const er = h("p", { class: "er", role: "alert" });
  const submit = h("button", { class: "pri", type: "submit" }, "감사 보내기");

  const refresh = () => {
    const c = graphemeLength(content.value.trim());
    left.textContent = `${MAX_THANKS_LEN - c}자 남음`;
    submit.toggleAttribute("disabled", c > MAX_THANKS_LEN || graphemeLength(nick.value.trim()) > MAX_NICK_LEN);
  };
  for (const i of [nick, content]) i.addEventListener("input", refresh);
  refresh();

  return h(
    "form",
    {
      class: "panel",
      onsubmit: (e) => {
        e.preventDefault();
        submit.setAttribute("disabled", "");
        er.textContent = "";
        api.createThanks({ recipientNick: nick.value.trim(), content: content.value.trim(), isPublic: (pub as HTMLInputElement).checked }).then(
          (r) => onSaved(r),
          (err) => {
            er.textContent = errorMessage(err);
            refresh();
          },
        );
      },
    },
    h("p", { class: "h" }, "고마운 마음 하나 적기"),
    h("label", { for: "t-nick" }, "누구에게?"),
    nick,
    h("label", { for: "t-content" }, "뭐가 고마웠어?"),
    content,
    left,
    h("label", { class: "choice", for: "t-public" }, pub, "벽에 내용도 공개할래?"),
    er,
    submit,
  );
}
