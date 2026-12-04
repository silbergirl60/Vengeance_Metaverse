import { formatVisitors } from "../../shared/copy";
import { INLINE_CLIENT } from "./inline-client";

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export const HANBOK: ReadonlyArray<readonly [string, string, string]> = [
  ["dahong", "다홍", "#D94A3D"],
  ["jjok", "쪽빛", "#2F4F8F"],
  ["songhwa", "송화", "#E8C547"],
  ["yeondu", "연두", "#8DBF5A"],
  ["bunhong", "분홍", "#E79BB0"],
];

const CSS = `:root{--ink:#1b1525;--page:#fff6ee;--ember:#ff7a45;--ember-d:#e2552a;--peach:#ffe9dc;--dot:#ffc4a8;--paper:#fff3c4;--lime:#cbffa5;--muted:#6d6378;--jua:"Jua","IBM Plex Sans KR",sans-serif}
*{box-sizing:border-box}html{background:var(--page)}body{margin:0;min-height:100vh;color:var(--ink);font:16px/1.6 "IBM Plex Sans KR",-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif;
background:linear-gradient(transparent 0 360px,var(--page) 360px),radial-gradient(var(--dot) 3px,transparent 3.5px) 0 0/24px 24px,radial-gradient(var(--dot) 3px,transparent 3.5px) 12px 12px/24px 24px,var(--peach);background-repeat:no-repeat,repeat,repeat}
.bar{position:sticky;top:0;z-index:2;background:var(--ink);color:#fffaf2;text-align:center;font-size:12px;font-weight:600;padding:7px 8px}
main{max-width:480px;margin:0 auto;padding:16px 16px 56px}
.hero{text-align:center;padding:12px 0 18px}
.title{margin:0;font:32px/1.25 var(--jua);color:var(--ember);text-shadow:-2px -2px 0 var(--ink),2px -2px 0 var(--ink),-2px 2px 0 var(--ink),2px 2px 0 var(--ink),0 -2px 0 var(--ink),0 2px 0 var(--ink),-2px 0 0 var(--ink),2px 0 0 var(--ink),4px 4px 0 var(--ink)}
.card{background:var(--paper);border:2.5px solid var(--ink);border-radius:8px;padding:18px;box-shadow:3px 3px 0 var(--ink)}.card.t{background:#f0ffe3}
.who{font-size:13px;font-weight:600;color:var(--muted);margin:0 0 6px}.txt{font-size:20px;font-weight:700;margin:6px 0;word-break:break-word}
.cond{display:inline-block;margin:8px 0 0;padding:4px 10px;background:#fff;border:1.5px solid var(--ink);border-radius:4px;color:var(--ember-d);font-weight:600;word-break:break-word}
.st{display:block;margin-top:10px;font-size:13px;color:var(--muted)}
.acts{display:flex;flex-wrap:wrap;justify-content:center;gap:4px 20px;margin-top:22px}.acts>:not(.sub){flex:1 1 100%;margin-bottom:10px}
button,.btn,input,select{font:inherit}
button,.btn{min-height:50px;padding:10px 16px;border:3px solid var(--ink);border-radius:10px;background:#fff;color:var(--ink);font-weight:600;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:4px 4px 0 var(--ink)}
button:active,.btn:active{transform:translate(3px,3px);box-shadow:1px 1px 0 var(--ink)}
.pri{background:var(--ember)}.ok{background:var(--lime)}
.sub{min-height:44px;border:0;background:none;box-shadow:none;padding:8px 4px;font-size:13px;color:var(--muted);text-decoration:underline}
a.btn.sub{display:inline-flex}
form,#rc,#bc{margin-top:18px;padding:18px;background:#fff;border:2.5px solid var(--ink);border-radius:8px;box-shadow:3px 3px 0 var(--ink)}
form>p:first-child,#rc>p:first-child,#bc>p:first-child{margin:0 0 6px;font:22px/1.3 var(--jua)}
label{display:block;margin:10px 0 4px;font-size:14px;font-weight:600}input[type=text]{width:100%;padding:11px 14px;border:2px solid var(--ink);border-radius:8px}
#ob label:has(input[type=radio]){display:inline-flex;align-items:center;gap:6px;margin:4px 8px 4px 0;padding:6px 12px;border:2px solid var(--ink);border-radius:6px;background:#fff}
#ob label:has(input:checked){background:#ffd9c7;box-shadow:2px 2px 0 var(--ink)}#ob label input[type=radio]{position:absolute;opacity:0;width:1px;height:1px}#ob label:has(input[type=radio]:focus-visible){outline:3px solid var(--ember);outline-offset:2px}
#ob>p:not(:first-child):not(.hint):not(.er){margin:12px 0 4px;font-size:14px;font-weight:600}
form .pri,#rc .pri{width:100%;margin-top:12px}
.hint{margin:4px 0 0;font-size:12px;color:var(--muted)}.sw{display:inline-block;width:18px;height:18px;border-radius:50%;border:2px solid var(--ink);vertical-align:-3px}
code{display:block;font-size:20px;font-weight:700;padding:12px;background:var(--paper);border:2px dashed var(--ink);border-radius:8px;word-break:break-all}[hidden]{display:none!important}.er{color:var(--ember-d);font-weight:600}
.home{text-align:center;margin-top:24px}`;

export interface LayoutOpts {
  title: string;
  ogTitle: string;
  ogDescription?: string;
  body: string;
  /** null when the counter is unavailable → neutral bar text. */
  visitors: number | null;
  /** Big outlined title above the card. */
  hero?: string;
  /** Include onboarding form + inline client (interactive pages). */
  interactive?: { viewer: "anon" | "user" };
}

function onboarding(): string {
  const colors = HANBOK.map(
    ([id, name, hex], i) =>
      `<label><input type="radio" name="c" value="${id}"${i === 0 ? " checked" : ""}> <span class="sw" style="background:${hex}"></span>${name}</label>`,
  ).join("");
  return `<form id="ob" hidden><p>먼저 이름표부터 달아 주세요</p>
<label>별명 <input type="text" name="n" maxlength="24" required></label><p class="hint">별명은 12자까지</p>
<label><input type="radio" name="s" value="bird" checked> 새</label><label><input type="radio" name="s" value="mouse"> 쥐</label>
<p>한복 색</p>${colors}
<p class="er" id="er"></p><button class="pri" type="submit">시작하기</button>
<button class="sub" id="rt" type="button">이미 장부가 있나요? 복구 코드로 이어하기</button></form>
<form id="rv" hidden><label>복구 코드 <input type="text" name="code" autocomplete="off" required></label>
<p class="er" id="rer"></p><button class="pri" type="submit">이어하기</button></form>
<div id="rc" hidden><p>이 코드를 적어 두면 다른 폰에서도 장부를 이어 쓸 수 있어요</p><code id="code"></code>
<p class="er" id="np" hidden>이 브라우저는 장부를 기억하지 못할 수 있어요. 복구 코드를 꼭 저장하세요</p><button class="pri" id="go" type="button">적어 뒀어요</button></div>`;
}

export function layout(o: LayoutOpts): string {
  const desc = o.ogDescription === undefined ? "" : `\n<meta property="og:description" content="${escapeHtml(o.ogDescription)}">`;
  const inter = o.interactive
    ? `${onboarding()}<script>${INLINE_CLIENT}</script>`
    : "";
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(o.title)}</title>
<meta property="og:type" content="website"><meta property="og:site_name" content="사소한 원한의 서">
<meta property="og:title" content="${escapeHtml(o.ogTitle)}">${desc}
<meta name="theme-color" content="#1b1525"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+KR:wght@400;600;700&family=Jua&display=swap">
<style>${CSS}</style></head>
<body data-viewer="${o.interactive?.viewer ?? "none"}"><div class="bar">${escapeHtml(o.visitors === null ? "사소한 원한의 서" : formatVisitors(o.visitors))}</div>
<main>${o.hero ? `<div class="hero"><h1 class="title">${escapeHtml(o.hero)}</h1></div>` : ""}${o.body}<p class="home"><a class="btn sub" href="/">사소한 원한의 서 열어 보기</a></p>${inter}</main></body></html>`;
}

export const NOT_FOUND_TITLE = "사소한 원한의 서";
export const notFoundBody = `<div class="card"><p class="txt">이 장부는 찾을 수 없어요</p></div>`;

export const HTML_HEADERS = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" } as const;
