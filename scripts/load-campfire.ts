/**
 * Campfire load test.
 *
 *   npm run load -- --url ws://localhost:8787 --rooms 25 --per-room 40 --duration 60
 *
 * Every fake client: device key → POST /api/campfire/join {room} → WS /ws/campfire/{room}?t= → `mv` 5/s
 * (random walk). Measures `st` inter-arrival p95 (per client, during the measuring window only),
 * connection failure rate and `full` count. Pass: p95 ≤ 250ms and failure rate < 1% (exit 1 otherwise).
 *
 * Users: `per-room` users are needed (user i takes slot i in every room — one uid may sit in many rooms).
 *  - default: created via POST /api/users, each with its own `CF-Connecting-IP` header (only honoured by
 *    local `wrangler dev`; on the real edge the header is set by Cloudflare).
 *  - `--keys <file>`: reuse device keys from a JSON array (created on first run if missing).
 *  - staging: `--seed-sql loadtest/seed.sql --keys loadtest/keys.json` writes users offline and exits; apply with
 *    `wrangler d1 execute DB --env staging --remote --file loadtest/seed.sql`, then run with `--keys loadtest/keys.json`.
 *    STAGING ONLY — never apply the seed to production. `loadtest/` is gitignored; keys.json holds plaintext device keys.
 * Rooms are explicit public rooms `p-{base}`…`p-{base+rooms-1}` (`--base`, default 9000).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { hashKey, newDeviceKey, newId, newRecoveryCode, normalizeRecoveryCode } from "../src/worker/identity/keys.ts";

const { values: a } = parseArgs({
  options: {
    url: { type: "string", default: "ws://localhost:8787" },
    rooms: { type: "string", default: "25" },
    "per-room": { type: "string", default: "40" },
    duration: { type: "string", default: "60" },
    base: { type: "string", default: "9000" },
    keys: { type: "string" },
    "seed-sql": { type: "string" },
  },
});
const ROOMS = Number(a.rooms);
const PER_ROOM = Number(a["per-room"]);
const DURATION_MS = Number(a.duration) * 1000;
const BASE = Number(a.base);
const WS_BASE = a.url!.replace(/\/$/, "");
const HTTP_BASE = WS_BASE.replace(/^ws/, "http");
const MV_INTERVAL_MS = 200; // 5/s
const CONNECT_CONCURRENCY = 25;
const P95_LIMIT_MS = 250;
const FAIL_LIMIT = 0.01;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sqlStr = (s: string) => `'${s.replaceAll("'", "''")}'`;

async function seedSql(out: string, keysFile: string): Promise<void> {
  console.warn("WARNING: STAGING ONLY — never run this seed against production (use --env staging --remote).");
  console.warn("keys file holds plaintext device keys: keep it out of git (loadtest/ is gitignored).");
  mkdirSync(dirname(out), { recursive: true });
  mkdirSync(dirname(keysFile), { recursive: true });
  const keys: string[] = [];
  const rows: string[] = [];
  const now = Date.now();
  for (let i = 0; i < PER_ROOM; i++) {
    const id = newId();
    const key = newDeviceKey();
    keys.push(key);
    const rec = await hashKey(normalizeRecoveryCode(newRecoveryCode()));
    rows.push(
      `INSERT INTO users(id, nickname, species, color, recovery_hash, created_at) VALUES(${sqlStr(id)}, ${sqlStr(`부하${i}`)}, 'bird', 'jjok', ${sqlStr(rec)}, ${now});`,
      `INSERT INTO device_keys(key_hash, user_id) VALUES(${sqlStr(await hashKey(key))}, ${sqlStr(id)});`,
    );
  }
  writeFileSync(out, rows.join("\n") + "\n");
  writeFileSync(keysFile, JSON.stringify(keys));
  console.log(`wrote ${PER_ROOM} users → ${out}, keys → ${keysFile}`);
}

async function createUsers(n: number, from = 0): Promise<string[]> {
  const keys: string[] = [];
  for (let i = from; i < from + n; i++) {
    const r = await fetch(`${HTTP_BASE}/api/users`, {
      method: "POST",
      headers: { "content-type": "application/json", "CF-Connecting-IP": `10.77.${(i >> 8) & 255}.${i & 255}` },
      body: JSON.stringify({ nickname: `부하${i}`, species: i % 2 ? "mouse" : "bird", color: "jjok" }),
    });
    if (!r.ok) throw new Error(`POST /api/users → ${r.status} (on a real edge use --seed-sql/--keys)`);
    keys.push(((await r.json()) as { deviceKey: string }).deviceKey);
  }
  return keys;
}

async function loadKeys(): Promise<string[]> {
  if (a.keys && existsSync(a.keys)) {
    const keys = JSON.parse(readFileSync(a.keys, "utf8")) as string[];
    if (keys.length >= PER_ROOM) return keys.slice(0, PER_ROOM);
    console.log(`${a.keys} has ${keys.length} keys; creating ${PER_ROOM - keys.length} more`);
    const all = keys.concat(await createUsers(PER_ROOM - keys.length, keys.length));
    writeFileSync(a.keys, JSON.stringify(all));
    return all;
  }
  const keys = await createUsers(PER_ROOM);
  if (a.keys) {
    mkdirSync(dirname(a.keys), { recursive: true });
    writeFileSync(a.keys, JSON.stringify(keys));
  }
  return keys;
}

interface Client {
  ws: WebSocket | null;
  inited: boolean;
  failed: boolean;
  full: boolean;
  lastSt: number;
  gaps: number[];
  x: number;
  y: number;
}

let measuring = false;
let stopping = false;

function connect(room: string, key: string): Promise<Client> {
  const c: Client = { ws: null, inited: false, failed: false, full: false, lastSt: 0, gaps: [], x: 320, y: 220 };
  return (async () => {
    let wsUrl: string;
    try {
      const r = await fetch(`${HTTP_BASE}/api/campfire/join`, {
        method: "POST",
        headers: { "content-type": "application/json", Authorization: `Device ${key}` },
        body: JSON.stringify({ room }),
      });
      if (!r.ok) throw new Error(String(r.status));
      wsUrl = ((await r.json()) as { wsUrl: string }).wsUrl;
    } catch {
      c.failed = true;
      return c;
    }
    await new Promise<void>((done) => {
      const ws = new WebSocket(WS_BASE + wsUrl);
      c.ws = ws;
      const timeout = setTimeout(() => {
        c.failed = true;
        done();
      }, 15_000);
      ws.onmessage = (e) => {
        const m = JSON.parse(String(e.data)) as { t: string };
        if (m.t === "init") {
          c.inited = true;
          clearTimeout(timeout);
          done();
        } else if (m.t === "full") {
          c.full = true;
        } else if (m.t === "st") {
          const now = performance.now();
          if (measuring && c.lastSt) c.gaps.push(now - c.lastSt);
          c.lastSt = now;
        }
      };
      ws.onclose = () => {
        if (!stopping) c.failed = true; // closed before init, or dropped mid-run
        clearTimeout(timeout);
        done();
      };
      ws.onerror = () => {}; // onclose follows
    });
    return c;
  })();
}

function p(sorted: number[], q: number): number {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]! : NaN;
}

async function main(): Promise<void> {
  if (a["seed-sql"]) {
    if (!a.keys) throw new Error("--seed-sql needs --keys <file>");
    return seedSql(a["seed-sql"], a.keys);
  }
  const total = ROOMS * PER_ROOM;
  console.log(`load: ${ROOMS} rooms × ${PER_ROOM} = ${total} clients, ${DURATION_MS / 1000}s @ ${WS_BASE}`);
  const keys = await loadKeys();

  const jobs: [string, string][] = [];
  for (let i = 0; i < PER_ROOM; i++) for (let r = 0; r < ROOMS; r++) jobs.push([`p-${BASE + r}`, keys[i]!]);
  const clients: Client[] = [];
  const t0 = performance.now();
  for (let i = 0; i < jobs.length; i += CONNECT_CONCURRENCY) {
    clients.push(...(await Promise.all(jobs.slice(i, i + CONNECT_CONCURRENCY).map(([room, key]) => connect(room, key)))));
  }
  const connected = clients.filter((c) => c.inited && !c.failed).length;
  console.log(`connected ${connected}/${total} in ${((performance.now() - t0) / 1000).toFixed(1)}s`);

  // Each client moves 5/s, phases spread so the room sees a steady stream.
  const timers = clients.map((c) =>
    setTimeout(() => {
      const iv = setInterval(() => {
        if (!c.ws || c.ws.readyState !== WebSocket.OPEN) return;
        c.x = Math.max(0, Math.min(640, c.x + (Math.random() - 0.5) * 20));
        c.y = Math.max(0, Math.min(360, c.y + (Math.random() - 0.5) * 20));
        c.ws.send(JSON.stringify({ t: "mv", x: c.x, y: c.y }));
      }, MV_INTERVAL_MS);
      timers.push(iv as unknown as ReturnType<typeof setTimeout>);
    }, Math.random() * MV_INTERVAL_MS),
  );
  await sleep(2000); // warm-up: first ticks after everyone starts moving are not measured
  for (const c of clients) c.lastSt = 0;
  measuring = true;
  await sleep(DURATION_MS);
  measuring = false;
  stopping = true;
  timers.forEach((t) => clearInterval(t));
  for (const c of clients) c.ws?.close(1000);

  const gaps = clients.flatMap((c) => c.gaps).sort((x, y) => x - y);
  const failed = clients.filter((c) => c.failed || !c.inited).length;
  const full = clients.filter((c) => c.full).length;
  const failRate = failed / total;
  const p95 = p(gaps, 0.95);
  console.log(`st gaps: n=${gaps.length} p50=${p(gaps, 0.5).toFixed(0)}ms p95=${p95.toFixed(0)}ms p99=${p(gaps, 0.99).toFixed(0)}ms max=${(gaps.at(-1) ?? NaN).toFixed(0)}ms`);
  console.log(`connection failures: ${failed}/${total} (${(failRate * 100).toFixed(2)}%), full: ${full}`);
  const ok = p95 <= P95_LIMIT_MS && failRate < FAIL_LIMIT;
  console.log(ok ? "PASS" : `FAIL (need p95 ≤ ${P95_LIMIT_MS}ms and failure rate < ${FAIL_LIMIT * 100}%)`);
  await sleep(500);
  process.exit(ok ? 0 : 1);
}

await main();
