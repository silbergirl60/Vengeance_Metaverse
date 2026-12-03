import { Hono } from "hono";
import type { GrudgeState } from "../../shared/types";
import { visitorTotalSafe } from "../counter/routes";
import type { Env } from "../env";
import { applyTransition, getGrudgeRow, HttpError } from "../grudges/repo";
import { roleOf } from "../grudges/state";
import { userFromCookie } from "../identity/middleware";
import { isBlocked } from "../moderation/limits";
import { escapeHtml as h, HTML_HEADERS, layout, NOT_FOUND_TITLE, notFoundBody } from "./layout";

const STATE_LABEL: Record<GrudgeState, string> = {
  written: "아직 전해지지 않았어요",
  delivered: "전해졌어요",
  promised: "약속했어요",
  declined: "억울하다고 했어요",
  resolved: "풀렸어요",
  burned: "",
};

export const grudgePage = new Hono<{ Bindings: Env }>();

grudgePage.get("/g/:id", async (c) => {
  const id = c.req.param("id");
  const viewer = await userFromCookie(c);
  const visitors = await visitorTotalSafe(c.env, c.executionCtx);
  const notFound = () =>
    c.body(layout({ title: NOT_FOUND_TITLE, ogTitle: NOT_FOUND_TITLE, body: notFoundBody, visitors }), 404, HTML_HEADERS);

  let g = await getGrudgeRow(c.env.DB, id);
  if (!g || g.hidden === 1 || g.state === "burned") return notFound();
  if (viewer && (await isBlocked(c.env.DB, viewer.id, g.author_id))) return notFound();

  const role = roleOf(g, viewer?.id ?? null);
  // Same as the API GET: only a signed-in recipient opens it (anonymous / crawlers never do).
  if (role === "recipient" && viewer && g.state === "written") {
    try {
      g = { ...g, state: (await applyTransition(c.env.DB, id, "open", viewer.id)).state };
    } catch (e) {
      if (!(e instanceof HttpError) || e.status !== 409) throw e;
      g = (await getGrudgeRow(c.env.DB, id)) ?? g;
    }
  }

  const eid = h(id);
  const act = (a: string, label: string, url: string, cls = "", body?: object) =>
    `<button class="${cls}" data-act="${a}" data-u="${url}"${body ? ` data-b="${h(JSON.stringify(body))}"` : ""}>${label}</button>`;
  const share = `<button data-act="share">친구에게 다시 알리기</button>`;
  const play = `/play?room=g-${eid}`;
  let buttons = "";
  if ((role === "recipient" || role === "anon") && (g.state === "written" || g.state === "delivered")) {
    buttons =
      act("accept", `「${h(g.condition)}」 해 줄게 (수락)`, `/api/grudges/${eid}/accept`, "pri") +
      act("decline", "억울함", `/api/grudges/${eid}/decline`) +
      act("block", "차단", "/api/blocks", "sub", { grudgeId: id }) +
      act("report", "신고", "/api/reports", "sub", { type: "grudge", id });
  } else if (role === "recipient" && g.state === "resolved") {
    buttons = `<a class="btn pri" href="${play}">같이 태우러 가기</a>`;
  } else if (role === "author") {
    if (g.state === "promised") buttons = act("resolve", "받았음 (풀어 주기)", `/api/grudges/${eid}/resolve`, "pri");
    if (g.state === "resolved") {
      buttons =
        `<button class="pri" data-act="burn" data-href="${play}">같이 태우러 가기</button>` +
        `<div id="bc" hidden><p>내용도 보여 줄래?</p><a class="btn" href="${play}&amp;burn=${eid}&amp;public=1">예</a> <a class="btn pri" href="${play}&amp;burn=${eid}&amp;public=0">아니요</a></div>`;
    } else buttons += share;
  }

  const body = `<div class="card"><p class="who">${h(g.authorNick)}님이 ${h(g.recipient_nick)}님에게</p>
<p class="txt">${h(g.content)}</p><p class="cond">풀리는 조건: ${h(g.condition)}</p>
<span class="st">${STATE_LABEL[g.state]}</span>${buttons ? `<div class="acts">${buttons}</div>` : ""}</div>`;

  return c.body(
    layout({
      title: `${g.authorNick}님의 사소한 원한`,
      ogTitle: `${g.authorNick}님이 당신에게 사소한 원한을 적었습니다`,
      ogDescription: `풀리는 조건: ${g.condition}`,
      body,
      visitors,
      interactive: { viewer: viewer ? "user" : "anon" },
    }),
    200,
    HTML_HEADERS,
  );
});
