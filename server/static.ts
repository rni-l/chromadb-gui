import { serveStatic } from "@hono/node-server/serve-static";
import type { Hono } from "hono";

/**
 * Mount built frontend static assets and SPA fallback for production mode.
 *
 * - `/assets/*` contains Vite content-hashed chunks: cache immutably when present,
 *   and return 404 (never `index.html`) when a stale hash is requested so browsers
 *   never receive `text/html` for a JS module import.
 * - `index.html` and SPA fallback routes send `Cache-Control: no-store` so browsers
 *   and WKWebView never serve a stale HTML entry via RFC 9111 heuristic freshness
 *   across rebuilds or desktop app upgrades.
 */
export function mountStatic(app: Hono, dist: string) {
  app.on(
    ["GET", "HEAD"],
    "/assets/*",
    async (c, next) => {
      await next();
      if (c.res.status === 200 || c.res.status === 206) {
        c.res.headers.set("Cache-Control", "public, max-age=31536000, immutable");
      }
    },
    serveStatic({ root: dist }),
    (c) => {
      c.header("Cache-Control", "no-store");
      return c.text("Not Found", 404);
    },
  );

  const staticFiles = serveStatic({ root: dist });
  const indexHtml = serveStatic({ root: dist, path: "index.html" });

  app.on(["GET", "HEAD"], "*", async (c, next) => {
    const p = c.req.path;
    if (p === "/api" || p.startsWith("/api/") || p.startsWith("/assets/")) return next();
    let res = await staticFiles(c, async () => {});
    if (!res) res = await indexHtml(c, async () => {});
    if (!res) return next();
    res.headers.set("Cache-Control", "no-store");
    return res;
  });
}
