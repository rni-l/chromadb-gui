import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type { ExportedConfig, ImportConfigResult, LocalModelStatus, OllamaModelInfo } from "../../shared/types.ts";
import type { Deps } from "../app.ts";
import { DEFAULT_PROFILE } from "../config-store.ts";
import { createEmbedder, normalizeOllamaUrl, resetDefaultEmbedder } from "../embeddings.ts";

const profileInput = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1, "名称不能为空"),
  type: z.enum(["default", "openai", "ollama", "gemini", "cohere", "azure-openai"]),
  model: z.string().trim().optional(),
  baseUrl: z.string().trim().optional(),
  apiKey: z.string().optional(),
  dimensions: z.number().int().positive().optional(),
  apiVersion: z.string().trim().optional(),
  headers: z.record(z.string(), z.string()).optional(),
});

function dirSize(dir: string): number {
  if (!existsSync(dir)) return 0;
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) total += dirSize(full);
    else if (entry.isFile()) total += statSync(full).size;
  }
  return total;
}

function localModelStatus(homeDir: string): LocalModelStatus {
  const path = join(homeDir, "models");
  const sizeBytes = dirSize(path);
  return { cached: sizeBytes > 1024 * 1024, sizeBytes, path };
}

export function profileRoutes({ store }: Deps) {
  const r = new Hono();

  r.get("/", (c) => c.json(store.listProfiles()));

  r.post("/", async (c) => {
    const input = profileInput.parse(await c.req.json());
    return c.json(store.saveProfile({ ...input, id: undefined }), 201);
  });

  r.put("/:id", async (c) => {
    const input = profileInput.parse(await c.req.json());
    return c.json(store.saveProfile({ ...input, id: c.req.param("id") }));
  });

  r.delete("/:id", (c) => {
    if (c.req.param("id") === "default") throw new HTTPException(400, { message: "内置配置不可删除" });
    store.deleteProfile(c.req.param("id"));
    return c.body(null, 204);
  });

  /** Embed a sample sentence; blank apiKey falls back to the stored key. */
  r.post("/test", async (c) => {
    const input = profileInput.parse(await c.req.json());
    const stored = input.id ? store.getProfile(input.id) : undefined;
    const t = Date.now();
    try {
      const [v] = await createEmbedder(
        { ...input, id: input.id ?? "test", apiKey: input.apiKey || stored?.apiKey },
        store.getSettings(),
      ).generate(["ChromaDB GUI embedding test"]);
      return c.json({ ok: true, dimension: v.length, latencyMs: Date.now() - t, sample: v.slice(0, 8) });
    } catch (e) {
      return c.json({ ok: false, error: (e as Error).message, latencyMs: Date.now() - t });
    }
  });

  /** List locally installed Ollama models via server proxy (avoids browser CORS). */
  r.post("/ollama-models", async (c) => {
    const { baseUrl } = z.object({ baseUrl: z.string().optional() }).parse(await c.req.json());
    const base = normalizeOllamaUrl(baseUrl);
    try {
      const res = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { models?: Array<{ name: string; size?: number }> };
      const models: OllamaModelInfo[] = (data.models ?? []).map((m) => ({ name: m.name, size: m.size }));
      return c.json({ models });
    } catch (e) {
      throw new HTTPException(502, { message: `无法连接 Ollama (${base})：${(e as Error).message}` });
    }
  });

  return r;
}

export function settingsRoutes({ store }: Deps) {
  const r = new Hono();
  r.get("/", (c) => c.json(store.getSettings()));
  r.put("/", async (c) => {
    const input = z.object({ hfEndpoint: z.string().trim().optional() }).parse(await c.req.json());
    return c.json(store.saveSettings(input));
  });

  r.get("/local-model", (c) => c.json(localModelStatus(store.dir)));

  r.post("/local-model/download", async (c) => {
    const t = Date.now();
    const [v] = await createEmbedder(DEFAULT_PROFILE, store.getSettings()).generate(["ChromaDB GUI model warmup"]);
    return c.json({ ...localModelStatus(store.dir), dimension: v.length, latencyMs: Date.now() - t });
  });

  r.delete("/local-model", (c) => {
    const dir = join(store.dir, "models");
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    resetDefaultEmbedder();
    return c.json(localModelStatus(store.dir));
  });

  r.get("/export-config", (c) => {
    const exported: ExportedConfig = {
      version: 1,
      exportedAt: new Date().toISOString(),
      connections: store.listConnections(),
      embeddingProfiles: store.listProfiles().filter((p) => !p.builtin),
      settings: store.getSettings(),
    };
    return c.json(exported);
  });

  r.post("/import-config", async (c) => {
    const input = z
      .object({
        version: z.literal(1).optional(),
        connections: z
          .array(
            z.object({
              name: z.string().trim().min(1),
              url: z.string().trim().url(),
              authType: z.enum(["none", "x-chroma-token", "bearer", "basic"]),
              tenant: z.string().trim().optional(),
              database: z.string().trim().optional(),
              color: z.string().optional(),
              readOnly: z.boolean().optional(),
            }),
          )
          .default([]),
        embeddingProfiles: z
          .array(
            z.object({
              name: z.string().trim().min(1),
              type: z.enum(["openai", "ollama", "gemini", "cohere", "azure-openai"]),
              model: z.string().trim().optional(),
              baseUrl: z.string().trim().optional(),
              dimensions: z.number().int().positive().optional(),
              apiVersion: z.string().trim().optional(),
              headers: z.record(z.string(), z.string()).optional(),
            }),
          )
          .default([]),
        settings: z.object({ hfEndpoint: z.string().trim().optional() }).optional(),
      })
      .parse(await c.req.json());

    const existingConns = store.listConnections();
    const existingProfiles = store.listProfiles();
    let importedConnections = 0;
    let importedProfiles = 0;
    let skipped = 0;

    for (const conn of input.connections) {
      if (existingConns.some((e) => e.name === conn.name && e.url === conn.url)) {
        skipped++;
        continue;
      }
      store.saveConnection(conn);
      importedConnections++;
    }
    for (const prof of input.embeddingProfiles) {
      if (existingProfiles.some((e) => e.name === prof.name && e.type === prof.type && e.model === prof.model)) {
        skipped++;
        continue;
      }
      store.saveProfile(prof);
      importedProfiles++;
    }
    if (input.settings?.hfEndpoint !== undefined && !store.getSettings().hfEndpoint) {
      store.saveSettings({ hfEndpoint: input.settings.hfEndpoint });
    }
    const result: ImportConfigResult = { importedConnections, importedProfiles, skipped };
    return c.json(result);
  });

  return r;
}
