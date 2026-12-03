import { expect, test, type Page } from "@playwright/test";

/**
 * Smoke: A onboards → writes a grudge → gets the link. B opens the link and accepts (inline onboarding).
 * A resolves → goes to burn "together" (public). Both are in the grudge's g-room; B sees the public toast.
 * Each user gets its own CF-Connecting-IP so the per-IP signup limit never interferes.
 */
const CONTENT = "내 떡볶이 마지막 한 개를 먹었다";
const COND = "떡볶이 한 접시";

async function onboardSpa(page: Page, nick: string) {
  await page.goto("/");
  await expect(page).toHaveURL(/\/start$/);
  await page.getByLabel("별명").fill(nick);
  await page.getByRole("button", { name: "시작하기" }).click();
  await expect(page.locator("code.code")).toHaveText(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  await page.getByRole("button", { name: "적어 뒀어요" }).click();
  await expect(page).toHaveURL(/\/ledger$/);
}

test("grudge: write → accept → resolve → public burn toast in the shared g-room", async ({ browser }) => {
  const ctxA = await browser.newContext({ extraHTTPHeaders: { "CF-Connecting-IP": "10.0.0.1" } });
  const ctxB = await browser.newContext({ extraHTTPHeaders: { "CF-Connecting-IP": "10.0.0.2" } });
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();

  // ── A: onboarding → write → link ──
  await onboardSpa(a, "철수");
  await expect(a.locator(".bar")).toContainText("지금까지");
  await a.getByRole("button", { name: "원한 적기" }).click();
  await a.getByLabel("누구에게?").fill("영희");
  await a.getByLabel("무슨 일?").fill(CONTENT);
  await a.getByLabel("뭘 받으면 풀릴까?").fill(COND);
  const created = a.waitForResponse((r) => r.url().endsWith("/api/grudges") && r.request().method() === "POST");
  await a.getByRole("button", { name: "적어 두기" }).click();
  const { link } = (await (await created).json()) as { link: string };
  expect(link).toMatch(/^\/g\/[0-9A-Za-z]+$/);
  const id = link.slice(3);
  await expect(a.locator(".cards")).toContainText(CONTENT);

  // ── B: opens the link (anonymous) → accept → inline onboarding → accepted ──
  await b.goto(link);
  await expect(b.locator(".txt")).toHaveText(CONTENT);
  await b.getByRole("button", { name: `「${COND}」 해 줄게 (수락)` }).click();
  await b.locator("#ob").getByLabel("별명").fill("영희");
  await b.locator("#ob").getByRole("button", { name: "시작하기" }).click();
  await expect(b.locator("#code")).toHaveText(/\S{4}-\S{4}-\S{4}/);
  await b.getByRole("button", { name: "적어 뒀어요" }).click();
  await expect(b.locator(".st")).toHaveText("갚겠대요!");

  // ── A: resolve on the link page (session cookie) ──
  await a.goto(link);
  await a.getByRole("button", { name: "받았음 (풀어 주기)" }).click();
  await expect(a.locator(".st")).toHaveText("풀림 — 태우러 가요");

  // ── B: goes to the grudge's room first ──
  await b.reload();
  await b.getByRole("link", { name: "같이 태우러 가기" }).click();
  await expect(b).toHaveURL(new RegExp(`/play\\?room=g-${id}$`));
  await expect(b.locator(".count")).toHaveText("이 불 앞에 1명");

  // ── A: same room with burn params (public) → 🔥 태우기 ──
  await a.getByRole("button", { name: "같이 태우러 가기" }).click();
  await a.getByRole("link", { name: "예" }).click();
  await expect(a).toHaveURL(new RegExp(`/play\\?room=g-${id}&burn=${id}&public=1$`));
  await expect(a.locator(".count")).toHaveText("이 불 앞에 2명");
  await expect(b.locator(".count")).toHaveText("이 불 앞에 2명");
  await a.getByRole("button", { name: "🔥 태우기" }).click();

  const toast = `🔥 철수님이 '${CONTENT}' 원한을 태웠습니다 (떡볶이 한 접시로 해결)`;
  await expect(b.locator(".toast")).toHaveText(toast);
  await expect(a.locator(".toast")).toHaveText(toast);
  await expect(a.getByRole("button", { name: "🔥 태우기" })).toBeHidden();

  // Burned grudges disappear: the link page is gone.
  const gone = await b.request.get(link);
  expect(gone.status()).toBe(404);

  await ctxA.close();
  await ctxB.close();
});
