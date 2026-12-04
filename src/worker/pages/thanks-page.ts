import { Hono } from "hono";
import { visitorTotalSafe } from "../counter/routes";
import type { Env } from "../env";
import { userFromCookie } from "../identity/middleware";
import { isBlocked } from "../moderation/limits";
import { getThanksRow } from "../thanks/repo";
import { escapeHtml as h, HTML_HEADERS, layout, NOT_FOUND_TITLE, notFoundBody } from "./layout";

export const thanksPage = new Hono<{ Bindings: Env }>();

thanksPage.get("/t/:id", async (c) => {
  const id = c.req.param("id");
  const viewer = await userFromCookie(c);
  const visitors = await visitorTotalSafe(c.env, c.executionCtx);
  const t = await getThanksRow(c.env.DB, id);
  if (!t || t.hidden === 1 || (viewer && (await isBlocked(c.env.DB, viewer.id, t.author_id)))) {
    return c.body(layout({ title: NOT_FOUND_TITLE, ogTitle: NOT_FOUND_TITLE, body: notFoundBody, visitors }), 404, HTML_HEADERS);
  }

  const eid = h(id);
  const isAuthor = viewer?.id === t.author_id;
  const isStranger = !!viewer && !isAuthor && t.recipient_id !== null && t.recipient_id !== viewer.id;
  let buttons = "";
  if (t.state === "locked") {
    buttons = `<a class="btn" href="/wall">감사의 벽 보러 가기</a>`;
  } else if (isAuthor) {
    buttons = `<button data-act="share">친구에게 다시 알리기</button>`;
  } else if (!isStranger) {
    buttons =
      `<button class="ok" data-act="lock" data-u="/api/thanks/${eid}/lock">자물쇠 잠그기</button>` +
      `<button class="sub" data-act="report" data-u="/api/reports" data-b="${h(JSON.stringify({ type: "thanks", id }))}">신고</button>`;
  }

  const body = `<div class="card t"><p class="who">${h(t.authorNick)}님이 ${h(t.recipient_nick)}님에게</p>
<p class="txt">${h(t.content)}</p>${t.state === "locked" ? `<span class="st">잠겼어요 🔒</span>` : ""}${buttons ? `<div class="acts">${buttons}</div>` : ""}</div>`;

  return c.body(
    layout({
      title: `${t.authorNick}님의 사소한 감사`,
      ogTitle: `${t.authorNick}님이 당신에게 사소한 감사를 보냈습니다`,
      ogDescription: "자물쇠를 잠가 주세요",
      hero: isAuthor ? "내가 보낸 고마움" : "고마운 마음이 도착했어요",
      body,
      visitors,
      interactive: { viewer: viewer ? "user" : "anon" },
    }),
    200,
    HTML_HEADERS,
  );
});
