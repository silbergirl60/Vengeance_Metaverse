import { identity } from "../identity";
import { h } from "./dom";

export interface Page {
  mount(el: HTMLElement): void | (() => void);
}
type Loader = () => Promise<Page>;

const NEEDS_IDENTITY = new Set(["/ledger", "/play", "/wall"]);
const KNOWN = new Set(["/start", ...NEEDS_IDENTITY]);

export type Resolved = { redirect: string } | { route: string };

/** `next` only if it is a same-origin relative path (`/…`, not `//…` or `/\…`); else null. */
export function safeNext(next: string | null | undefined): string | null {
  if (!next || next[0] !== "/" || next[1] === "/" || next[1] === "\\") return null;
  return next;
}

/** /start that comes back to `here` (path + query) after onboarding or recovery. */
export function startWithNext(here: string): string {
  return safeNext(here) && !here.startsWith("/start") ? `/start?next=${encodeURIComponent(here)}` : "/start";
}

export function resolveRoute(path: string, hasIdentity: boolean, search = ""): Resolved {
  const home = hasIdentity ? "/ledger" : "/start";
  if (!KNOWN.has(path)) return { redirect: home };
  if (NEEDS_IDENTITY.has(path) && !hasIdentity) return { redirect: startWithNext(path + search) };
  return { route: path };
}

const RETRY_FLAG = "sasohan.chunkRetry";
export const LOAD_FAILED_TEXT = "페이지를 불러오지 못했어요. 새로고침해 주세요";

function sessionStore(): Storage | null {
  try {
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Loads a lazy route. A failed chunk import (typically a stale tab after a deploy) reloads the page
 * once, guarded by a sessionStorage flag that a successful load clears; if it already retried (or the
 * flag can't be stored) it shows LOAD_FAILED_TEXT instead of looping. null = a reload is underway.
 */
export async function loadPage(
  load: Loader,
  deps: { storage: Storage | null; reload: () => void } = { storage: sessionStore(), reload: () => location.reload() },
): Promise<Page | null> {
  const flag = {
    get: () => {
      try {
        return deps.storage?.getItem(RETRY_FLAG) ?? null;
      } catch {
        return null;
      }
    },
    set: (on: boolean) => {
      try {
        if (on) deps.storage?.setItem(RETRY_FLAG, "1");
        else deps.storage?.removeItem(RETRY_FLAG);
        return true;
      } catch {
        return false;
      }
    },
  };
  try {
    const page = await load();
    flag.set(false);
    return page;
  } catch {
    if (!flag.get() && deps.storage && flag.set(true)) {
      deps.reload();
      return null;
    }
    return { mount: (el) => void el.replaceChildren(h("p", { class: "er", role: "alert" }, LOAD_FAILED_TEXT)) };
  }
}

/** Route modules are lazy: Phaser (play/wall) never lands in the entry chunk. */
const LOADERS: Record<string, Loader> = {
  "/start": () => import("./onboarding").then((m) => m.onboardingPage(navigate)),
  "/ledger": () => import("./ledger").then((m) => m.ledgerPage),
  "/play": () => import("../game/play").then((m) => m.playPage),
  "/wall": () => import("../game/wall").then((m) => m.wallPage),
};

let outlet: HTMLElement;
let cleanup: void | (() => void);
let seq = 0;

export function navigate(path: string, replace = false): void {
  history[replace ? "replaceState" : "pushState"](null, "", path);
  void render();
}

async function render(): Promise<void> {
  const my = ++seq;
  const r = resolveRoute(location.pathname, identity.get() !== null, location.search);
  if ("redirect" in r) return navigate(r.redirect, true);
  const page = await loadPage(LOADERS[r.route]!);
  if (my !== seq || !page) return; // a newer navigation won, or a reload is underway
  if (typeof cleanup === "function") cleanup();
  outlet.replaceChildren();
  cleanup = page.mount(outlet);
  document.querySelectorAll<HTMLAnchorElement>("nav a").forEach((a) => {
    a.setAttribute("aria-current", a.getAttribute("href") === r.route ? "page" : "false");
  });
}

export function startRouter(el: HTMLElement): void {
  outlet = el;
  document.addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLAnchorElement>("a[data-link]");
    if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    navigate(a.getAttribute("href")!);
  });
  window.addEventListener("popstate", () => void render());
  void render();
}
