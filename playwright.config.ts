import { defineConfig } from "@playwright/test";

// `npm run e2e`: builds the client, then runs against a fresh local `wrangler dev` (own D1/DO state
// under .wrangler/e2e so repeated runs never hit the per-IP signup limit of the dev database).
const PORT = 8788;
const STATE = ".wrangler/e2e";

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  retries: 0,
  workers: 1,
  use: { baseURL: `http://localhost:${PORT}`, trace: "off", locale: "ko-KR" },
  webServer: {
    command:
      `rm -rf ${STATE} && npx wrangler d1 migrations apply DB --local --persist-to ${STATE} >/dev/null && ` +
      `npx wrangler dev --port ${PORT} --persist-to ${STATE}`,
    url: `http://localhost:${PORT}/api/health`,
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
