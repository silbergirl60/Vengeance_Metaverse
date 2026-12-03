import { defineConfig } from "vite";

// Run from repo root: `vite --config client/vite.config.ts`. `root` is client/.
// emptyOutDir=false keeps the committed client/dist/.gitkeep (wrangler needs the dir);
// the `build:client` script clears client/dist/assets first so stale hashed files don't pile up.
export default defineConfig({
  root: new URL(".", import.meta.url).pathname,
  resolve: { alias: { "@shared": new URL("../src/shared", import.meta.url).pathname } },
  build: { outDir: "dist", emptyOutDir: false, target: "es2022" },
  server: {
    // `npm run dev` (wrangler, :8787) in one terminal, `npm run dev:client` in another.
    proxy: Object.fromEntries(
      ["/api", "/g", "/t", "/ws"].map((p) => [p, { target: "http://localhost:8787", ws: p === "/ws" }]),
    ),
  },
});
