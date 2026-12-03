import type { Page } from "../ui/router";
/** Lazy route module. A later task replaces this with the 감사의 난간 scene. */
export const wallPage: Page = {
  mount(el) {
    el.textContent = "감사의 난간을 준비하고 있어요";
  },
};
