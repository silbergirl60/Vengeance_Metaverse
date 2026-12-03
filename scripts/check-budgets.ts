/**
 * Performance budgets. Run: `npm run budgets` (builds the client first). Exit 1 on any breach.
 *  - entry chunk (index.html's module script): ≤ 50KB gzip
 *  - all of client/dist (bundles + lazy Phaser chunk + sprites + html/css): ≤ 2MB
 *  - link page /g/:id sample response body: ≤ 100KB — rendered by a throwaway local `wrangler dev`
 *    (own state dir) with a worst-case grudge (max-length, multi-byte text).
 */
import { spawn } from "node:child_process";
import { readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const KB = 1024;
const LIMITS = { entryGzip: 50 * KB, distTotal: 2 * KB * KB, linkPage: 100 * KB };
const DIST = "client/dist";
const PORT = 8790;
const STATE = ".wrangler/budgets";

const fmt = (n: number) => `${(n / KB).toFixed(1)}KB`;
const results: { name: string; value: number; limit: number }[] = [];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function checkDist(): void {
  const html = readFileSync(join(DIST, "index.html"), "utf8");
  const m = /<script type="module"[^>]*src="\/([^"]+)"/.exec(html);
  if (!m) throw new Error("entry script not found in client/dist/index.html (run npm run build:client)");
  results.push({ name: `entry chunk gzip (${m[1]})`, value: gzipSync(readFileSync(join(DIST, m[1]))).length, limit: LIMITS.entryGzip });
  const total = walk(DIST).reduce((s, f) => s + statSync(f).size, 0);
  results.push({ name: "client/dist total (incl. Phaser chunk + sprites)", value: total, limit: LIMITS.distTotal });
}

async function waitFor(url: string, ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`timed out waiting for ${url}`);
}

function run(cmd: string): Promise<void> {
  return new Promise((ok, fail) => {
    const p = spawn(cmd, { shell: true, stdio: "ignore" });
    p.on("exit", (code) => (code === 0 ? ok() : fail(new Error(`${cmd} → exit ${code}`))));
  });
}

async function checkLinkPage(): Promise<void> {
  rmSync(STATE, { recursive: true, force: true });
  await run(`npx wrangler d1 migrations apply DB --local --persist-to ${STATE}`);
  const dev = spawn(`npx wrangler dev --port ${PORT} --persist-to ${STATE}`, { shell: true, stdio: "ignore", detached: true });
  try {
    const base = `http://localhost:${PORT}`;
    await waitFor(`${base}/api/health`, 60_000);
    const post = (path: string, body: unknown, key?: string) =>
      fetch(base + path, {
        method: "POST",
        headers: { "content-type": "application/json", ...(key ? { Authorization: `Device ${key}` } : {}) },
        body: JSON.stringify(body),
      });
    const u = await post("/api/users", { nickname: "가".repeat(12), species: "bird", color: "dahong" });
    if (!u.ok) throw new Error(`create user: ${u.status}`);
    const { deviceKey } = (await u.json()) as { deviceKey: string };
    // Worst case: max grapheme counts of 4-byte emoji (title, og tags and body all repeat the text).
    const g = await post("/api/grudges", { recipientNick: "나".repeat(12), content: "🔥".repeat(60), condition: "🍰".repeat(30) }, deviceKey);
    if (!g.ok) throw new Error(`create grudge: ${g.status} ${await g.text()}`);
    const { link } = (await g.json()) as { link: string };
    const anon = await fetch(base + link); // anonymous: includes onboarding form + inline client
    const author = await fetch(base + link, { headers: { Cookie: `sk=${deviceKey}` } });
    if (anon.status !== 200 || author.status !== 200) throw new Error(`link page: ${anon.status}/${author.status}`);
    const size = Math.max((await anon.arrayBuffer()).byteLength, (await author.arrayBuffer()).byteLength);
    results.push({ name: `link page body (${link})`, value: size, limit: LIMITS.linkPage });
  } finally {
    try {
      process.kill(-dev.pid!, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
}

checkDist();
await checkLinkPage();
let failed = false;
for (const r of results) {
  const ok = r.value <= r.limit;
  failed ||= !ok;
  console.log(`${ok ? "PASS" : "FAIL"}  ${r.name}: ${fmt(r.value)} / ${fmt(r.limit)}`);
}
process.exit(failed ? 1 : 0);
