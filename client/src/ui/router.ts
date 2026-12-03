import { identity } from "../identity";

export interface Page {
  mount(el: HTMLElement): void | (() => void);
}
type Loader = () => Promise<Page>;

const NEEDS_IDENTITY = new Set(["/ledger", "/play", "/wall"]);
const KNOWN = new Set(["/start", ...NEEDS_IDENTITY]);

export type Resolved = { redirect: string } | { route: string };

export function resolveRoute(path: string, hasIdentity: boolean): Resolved {
  const home = hasIdentity ? "/ledger" : "/start";
  if (!KNOWN.has(path)) return { redirect: home };
  if (NEEDS_IDENTITY.has(path) && !hasIdentity) return { redirect: "/start" };
  return { route: path };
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
  const r = resolveRoute(location.pathname, identity.get() !== null);
  if ("redirect" in r) return navigate(r.redirect, true);
  const page = await LOADERS[r.route]!();
  if (my !== seq) return; // a newer navigation won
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
