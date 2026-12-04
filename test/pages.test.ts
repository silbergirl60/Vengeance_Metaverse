import { SELF, env } from "cloudflare:test";
import { afterEach, describe, it, expect } from "vitest";
import { call, user } from "./helpers";
import { counterHooks, getVisitorTotal } from "../src/worker/counter/routes";
import { COND_LABEL, formatVisitors, GRUDGE_STATE_LABEL } from "../src/shared/copy";
import { INLINE_CLIENT } from "../src/worker/pages/inline-client";

const page = (path: string, key?: string) =>
  SELF.fetch("https://example.com" + path, { headers: key ? { Cookie: `sk=${key}` } : {} });
const mkGrudge = async (key: string, over: Record<string, unknown> = {}) =>
  ((await (await call("POST", "/api/grudges", key, { recipientNick: "영희", content: "빌려간 우산", condition: "커피 사 줄게", ...over })).json()) as any).grudge.id as string;
const state = async (id: string) => (await env.DB.prepare("SELECT state FROM grudges WHERE id=?").bind(id).first<{ state: string }>())!.state;

it("GET /g/:id returns HTML with exact og:title and condition description", async () => {
  const a = await user("토끼");
  const id = await mkGrudge(a.key);
  const res = await page(`/g/${id}`);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/html");
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  const html = await res.text();
  expect(html).toContain('<meta property="og:title" content="토끼님이 당신에게 사소한 원한을 적었습니다">');
  expect(html).toContain('<meta property="og:description" content="풀리는 조건: 커피 사 줄게">');
});

it("response body < 100*1024 bytes and contains no 'phaser'", async () => {
  const a = await user("토끼");
  const html = await (await page(`/g/${await mkGrudge(a.key)}`)).text();
  expect(new TextEncoder().encode(html).length).toBeLessThan(100 * 1024);
  expect(html.toLowerCase()).not.toContain("phaser");
});

it("top bar shows formatVisitors(total)", async () => {
  const a = await user("토끼");
  const id = await mkGrudge(a.key);
  const total = await getVisitorTotal(env, { waitUntil: () => {} });
  expect(await (await page(`/g/${id}`)).text()).toContain(formatVisitors(total));
});

it("stranger view has no accept/decline/block buttons", async () => {
  const a = await user("토끼");
  const r = await user("받는이");
  const s = await user("제삼자");
  const id = await mkGrudge(a.key);
  expect((await call("POST", `/api/grudges/${id}/accept`, r.key)).status).toBe(200);
  const html = await (await page(`/g/${id}`, s.key)).text();
  expect(html).not.toContain("(수락)");
  expect(html).not.toContain("억울함");
  expect(html).not.toContain("차단");
  expect(html).not.toContain('data-act="accept"');
  expect(html).toContain("갚겠대요!");
});

it("anonymous gets recipient buttons for written but no transition; cookie recipient opens", async () => {
  const a = await user("토끼");
  const r = await user("받는이");
  const id = await mkGrudge(a.key);
  const anon = await (await page(`/g/${id}`)).text();
  expect(anon).toContain("커피 사 줄게");
  expect(anon).toContain('data-act="accept"');
  expect(anon).toContain('data-viewer="anon"');
  expect(await state(id)).toBe("written");
  // author opening own link does not deliver
  await page(`/g/${id}`, a.key);
  expect(await state(id)).toBe("written");
  const rec = await (await page(`/g/${id}`, r.key)).text();
  expect(rec).toContain("「커피 사 줄게」 해 줄게 (수락)");
  expect(rec).toContain("억울함");
  expect(rec).toContain("차단");
  expect(rec).toContain("신고");
  expect(await state(id)).toBe("delivered");
});

it("author+resolved view links to /play?room=g-{id}", async () => {
  const a = await user("토끼");
  const r = await user("받는이");
  const id = await mkGrudge(a.key);
  await call("POST", `/api/grudges/${id}/accept`, r.key);
  const promised = await (await page(`/g/${id}`, a.key)).text();
  expect(promised).toContain("받았음 (풀어 주기)");
  expect(promised).toContain("친구에게 다시 알리기");
  await call("POST", `/api/grudges/${id}/resolve`, a.key);
  const html = await (await page(`/g/${id}`, a.key)).text();
  expect(html).toContain("같이 태우러 가기");
  expect(html).toContain(`/play?room=g-${id}`);
  const rec = await (await page(`/g/${id}`, r.key)).text();
  expect(rec).toContain(`href="/play?room=g-${id}"`);
});

it("hidden / missing / blocked grudge → 404 with generic og:title", async () => {
  const a = await user("토끼");
  const r = await user("받는이");
  const id = await mkGrudge(a.key);
  await env.DB.prepare("UPDATE grudges SET hidden=1 WHERE id=?").bind(id).run();
  for (const path of [`/g/${id}`, "/g/nope"]) {
    const res = await page(path);
    expect(res.status).toBe(404);
    const html = await res.text();
    expect(html).toContain('<meta property="og:title" content="사소한 원한의 서">');
    expect(html).toContain("이 장부는 찾을 수 없어요");
    expect(html).not.toContain("토끼");
  }
  await env.DB.prepare("UPDATE grudges SET hidden=0 WHERE id=?").bind(id).run();
  await env.DB.prepare("INSERT INTO blocks(blocker_id, blocked_id) VALUES(?,?)").bind(r.id, a.id).run();
  expect((await page(`/g/${id}`, r.key)).status).toBe(404);
});

it("user text is HTML-escaped", async () => {
  const a = await user("<b>x</b>");
  const id = await mkGrudge(a.key, { content: "<script>alert(1)</script>", condition: '"><img src=x>' });
  const html = await (await page(`/g/${id}`)).text();
  expect(html).not.toContain("<script>alert(1)");
  expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  expect(html).not.toContain("<img src=x>");
  expect(html).not.toContain("<b>x</b>");
  expect(html).toContain("&quot;&gt;&lt;img src=x&gt;");
});

it("thanks page: OG, buttons, locked state", async () => {
  const a = await user("토끼");
  const r = await user("받는이");
  const id = ((await (await call("POST", "/api/thanks", a.key, { recipientNick: "영희", content: "고마워" })).json()) as any).thanks.id;
  const anon = await page(`/t/${id}`);
  expect(anon.status).toBe(200);
  const html = await anon.text();
  expect(html).toContain('<meta property="og:title" content="토끼님이 당신에게 사소한 감사를 보냈습니다">');
  expect(html).toContain('<meta property="og:description" content="자물쇠를 잠가 주세요">');
  expect(html).toContain("자물쇠 잠그기");
  expect(html).toContain("신고");
  expect(html).not.toContain("차단");
  expect(await (await page(`/t/${id}`, a.key)).text()).toContain("친구에게 다시 알리기");
  await call("POST", `/api/thanks/${id}/lock`, r.key);
  const locked = await (await page(`/t/${id}`, r.key)).text();
  expect(locked).toContain("잠겼어요 🔒");
  expect(locked).toContain('href="/wall"');
  expect(locked).not.toContain("자물쇠 잠그기");
  await env.DB.prepare("UPDATE thanks SET hidden=1 WHERE id=?").bind(id).run();
  expect((await page(`/t/${id}`)).status).toBe(404);
});

describe("visitor counter is slow or down", () => {
  const real = counterHooks.load;
  afterEach(() => {
    counterHooks.load = real;
    counterHooks.lastAt = 0;
  });

  it("a load slower than the timeout still lands: the next request gets its total without reloading", async () => {
    counterHooks.last = null;
    counterHooks.lastAt = 0;
    let calls = 0;
    counterHooks.load = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 400));
      return 777;
    };
    const first = await SELF.fetch("https://example.com/api/visitors");
    expect(first.status).toBe(503);
    await new Promise((r) => setTimeout(r, 600));
    const second = await SELF.fetch("https://example.com/api/visitors");
    expect(await second.json()).toEqual({ total: 777 });
    expect(calls).toBe(1);
  });

  it("slow counter: link pages stay 200 and fast, with the last cached total", async () => {
    const a = await user("토끼");
    const g = await mkGrudge(a.key);
    const t = ((await (await call("POST", "/api/thanks", a.key, { recipientNick: "영희", content: "고마워", public: false })).json()) as any).thanks.id;
    counterHooks.last = 4242;
    counterHooks.load = () => new Promise<number>(() => {}); // never settles
    for (const path of [`/g/${g}`, `/t/${t}`]) {
      const t0 = Date.now();
      const res = await page(path);
      expect(res.status).toBe(200);
      expect(Date.now() - t0).toBeLessThan(1000);
      expect(await res.text()).toContain(formatVisitors(4242));
    }
    const api = await SELF.fetch("https://example.com/api/visitors");
    expect(await api.json()).toEqual({ total: 4242 });
  });

  it("failing counter with nothing cached: neutral bar text; /api/visitors 503", async () => {
    const a = await user("토끼");
    const g = await mkGrudge(a.key);
    counterHooks.last = null;
    counterHooks.load = async () => {
      throw new Error("down");
    };
    const res = await page(`/g/${g}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<div class="bar">사소한 원한의 서</div>');
    const api = await SELF.fetch("https://example.com/api/visitors");
    expect(api.status).toBe(503);
    expect(await api.json()).toEqual({ error: "unavailable", reason: "unavailable" });
  });
});

it("onboarding form offers recovery-code continuation and the nickname hint; inline client ≤ 4KB", async () => {
  const a = await user("토끼");
  const html = await (await page(`/g/${await mkGrudge(a.key)}`)).text();
  expect(html).toContain('<button class="sub" id="rt" type="button">이미 장부가 있나요? 복구 코드로 이어하기</button>');
  expect(html).toMatch(/<form id="rv" hidden>[\s\S]*<input type="text" name="code"[\s\S]*<\/form>/);
  expect(html).toContain('<p class="hint">별명은 12자까지</p>');
  expect(html).toContain('"/api/recover"');
  expect(new TextEncoder().encode(INLINE_CLIENT).length).toBeLessThanOrEqual(4096);
});

it("SSR state labels and condition label come from the shared SPA copy", async () => {
  const a = await user("토끼");
  const r = await user("받는이");
  const id = await mkGrudge(a.key);
  let html = await (await page(`/g/${id}`, a.key)).text();
  expect(html).toContain(`<span class="st">${GRUDGE_STATE_LABEL.written}</span>`);
  expect(html).toContain(`<p class="cond">${COND_LABEL} 커피 사 줄게</p>`);
  await call("POST", `/api/grudges/${id}/accept`, r.key);
  html = await (await page(`/g/${id}`, a.key)).text();
  expect(html).toContain(`<span class="st">갚겠대요!</span>`);
  await call("POST", `/api/grudges/${id}/resolve`, a.key);
  html = await (await page(`/g/${id}`, a.key)).text();
  expect(html).toContain(`<span class="st">풀림 — 태우러 가요</span>`);
});
