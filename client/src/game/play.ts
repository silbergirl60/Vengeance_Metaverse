import type { Page } from "../ui/router";
/** Lazy route module. Task 14+ replaces this with the Phaser campfire (dynamic `import("phaser")`). */
export const playPage: Page = {
  mount(el) {
    el.textContent = "캠프파이어를 준비하고 있어요";
  },
};
