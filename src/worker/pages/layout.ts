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

const CSS = `*{box-sizing:border-box}body{margin:0;background:#f3ead7;color:#3b2f24;font:16px/1.6 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif}
.bar{position:sticky;top:0;background:#3b2f24;color:#f3ead7;text-align:center;font-size:13px;padding:8px}
main{max-width:480px;margin:0 auto;padding:20px 16px 48px}
.card{background:#fffaf0;border:1px solid #cdbb98;border-left:6px solid #a8402f;border-radius:4px;padding:20px;box-shadow:0 2px 0 #cdbb98}
.who{font-size:14px;color:#7a6650;margin:0 0 8px}.txt{font-size:20px;margin:8px 0;word-break:break-word}.cond{margin:12px 0 0;padding-top:10px;border-top:1px dashed #cdbb98;word-break:break-word}
.st{display:inline-block;margin-top:12px;font-size:13px;color:#a8402f}
.acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
button,.btn,input,select{font:inherit}
button,.btn{min-height:44px;padding:8px 14px;border:1px solid #3b2f24;border-radius:4px;background:#fffaf0;color:#3b2f24;text-decoration:none;display:inline-flex;align-items:center;cursor:pointer}
.pri{background:#a8402f;border-color:#a8402f;color:#fff}.sub{font-size:13px;border-color:#cdbb98;color:#7a6650}
form,#rc,#bc{margin-top:16px;padding:14px;background:#fffaf0;border:1px solid #cdbb98;border-radius:4px}
label{display:block;margin:8px 0 2px}input[type=text]{width:100%;padding:8px;border:1px solid #cdbb98;border-radius:4px}
.hint{margin:2px 0 0;font-size:13px;color:#7a6650}.sw{display:inline-block;width:14px;height:14px;border-radius:50%;vertical-align:-2px;margin-right:2px}
code{display:block;font-size:20px;padding:8px;background:#f3ead7;word-break:break-all}[hidden]{display:none!important}.er{color:#a8402f}`;

export interface LayoutOpts {
  title: string;
  ogTitle: string;
  ogDescription?: string;
  body: string;
  /** null when the counter is unavailable → neutral bar text. */
  visitors: number | null;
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
<style>${CSS}</style></head>
<body data-viewer="${o.interactive?.viewer ?? "none"}"><div class="bar">${escapeHtml(o.visitors === null ? "사소한 원한의 서" : formatVisitors(o.visitors))}</div>
<main>${o.body}<p><a class="btn sub" href="/">사소한 원한의 서 열어 보기</a></p>${inter}</main></body></html>`;
}

export const NOT_FOUND_TITLE = "사소한 원한의 서";
export const notFoundBody = `<div class="card"><p class="txt">이 장부는 찾을 수 없어요</p></div>`;

export const HTML_HEADERS = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" } as const;
