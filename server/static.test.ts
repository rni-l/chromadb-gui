import { Hono } from "hono";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mountStatic } from "./static.ts";

describe("mountStatic", () => {
  let dist = "";
  let app: Hono;

  beforeAll(() => {
    dist = mkdtempSync(join(tmpdir(), "chromadb-gui-static-"));
    mkdirSync(join(dist, "assets"), { recursive: true });
    writeFileSync(join(dist, "index.html"), "<!doctype html><div id='root'></div>");
    writeFileSync(join(dist, "favicon.svg"), "<svg></svg>");
    writeFileSync(join(dist, "assets", "VisualizeTab-new123.js"), "export const VisualizeTab = () => null;");

    app = new Hono();
    app.get("/api/health", (c) => c.json({ ok: true }));
    mountStatic(app, dist);
  });

  afterAll(() => {
    rmSync(dist, { recursive: true, force: true });
  });

  it("serves index.html with Cache-Control: no-store to prevent heuristic caching across upgrades", async () => {
    const res = await app.request("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/html/);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("serves SPA client routes with index.html and Cache-Control: no-store", async () => {
    const res = await app.request("/c/conn1/default_database/docs.v1?tab=visualize");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/html/);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toContain("<div id='root'>");
  });

  it("serves existing hashed assets with JS MIME type and immutable caching", async () => {
    const res = await app.request("/assets/VisualizeTab-new123.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/javascript/);
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });

  it("returns 404 (not text/html index.html) for missing hashed assets", async () => {
    const res = await app.request("/assets/VisualizeTab-stale999.js");
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).not.toMatch(/text\/html/);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("does not swallow unknown /api/* routes with SPA fallback", async () => {
    const ok = await app.request("/api/health");
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true });

    const missing = await app.request("/api/nonexistent");
    expect(missing.status).toBe(404);
    expect(missing.headers.get("content-type")).not.toMatch(/text\/html/);
  });

  it("supports HEAD requests for index.html and assets", async () => {
    const rootHead = await app.request("/", { method: "HEAD" });
    expect(rootHead.status).toBe(200);
    expect(rootHead.headers.get("cache-control")).toBe("no-store");

    const assetHead = await app.request("/assets/VisualizeTab-new123.js", { method: "HEAD" });
    expect(assetHead.status).toBe(200);
    expect(assetHead.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");

    const missingHead = await app.request("/assets/VisualizeTab-stale999.js", { method: "HEAD" });
    expect(missingHead.status).toBe(404);
  });
});
