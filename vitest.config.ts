import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    test: {
      projects: [
        {
          extends: false,
          plugins: [
            cloudflareTest({
              wrangler: { configPath: "./wrangler.jsonc" },
              miniflare: {
                bindings: {
                  TEST_MIGRATIONS: migrations,
                  TICKET_SECRET: "test-ticket-secret",
                  ADMIN_TOKEN: "test-admin-token",
                },
              },
            }),
          ],
          test: {
            name: "worker",
            setupFiles: ["./test/apply-migrations.ts"],
            include: ["test/**/*.test.ts"],
          },
        },
        {
          extends: false,
          resolve: { alias: { "@shared": new URL("./src/shared", import.meta.url).pathname } },
          test: {
            name: "client",
            environment: "jsdom",
            include: ["client/test/**/*.test.ts"],
          },
        },
      ],
    },
  };
});
