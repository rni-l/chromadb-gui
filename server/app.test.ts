// Integration tests against a real Chroma 1.x server.
//   docker compose up -d   (Chroma on :8010)
//   pnpm test
// Skipped automatically when Chroma is unreachable. A fake OpenAI-compatible
// embeddings server stands in for the hosted provider.

import { createServer, type Server } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CollectionDetail, CollectionSchema, ExportedCollectionConfig, ExportedConfig, GetRecordsResult, ImportConfigResult, LocalModelStatus, MigrationJob, SearchResult } from "../shared/types.ts";
import { createApp } from "./app.ts";
import { ConfigStore } from "./config-store.ts";

const CHROMA_URL = process.env.TEST_CHROMA_URL ?? "http://localhost:8010";
const reachable = await fetch(`${CHROMA_URL}/api/v2/heartbeat`, { signal: AbortSignal.timeout(2000) }).then(
  (r) => r.ok,
  () => false,
);

/** Deterministic 64-dim bag-of-words vectors: shared words → close vectors. */
function fakeEmbed(text: string) {
  const v = new Array(64).fill(0);
  for (const w of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    let h = 0;
    for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    v[h % 64] += 1;
  }
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

describe.skipIf(!reachable)("API against Chroma", () => {
  const { app } = createApp(new ConfigStore(mkdtempSync(join(tmpdir(), "chromadb-gui-test-"))));
  const db = `test_${Date.now()}`;
  let cid = "";
  let embedServer: Server;
  let embedCalls = 0;

  const call = async <T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> => {
    const res = await app.request(`/api${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, data: (text ? JSON.parse(text) : null) as T };
  };
  const col = (name = "") => `/connections/${cid}/databases/${db}/collections${name ? `/${name}` : ""}`;

  beforeAll(async () => {
    embedServer = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        embedCalls++;
        const { input } = JSON.parse(body) as { input: string[] };
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ data: input.map((t, index) => ({ index, embedding: fakeEmbed(t) })) }));
      });
    });
    await new Promise<void>((r) => embedServer.listen(0, "127.0.0.1", r));
    const port = (embedServer.address() as { port: number }).port;

    cid = (await call<{ id: string }>("POST", "/connections", { name: "test", url: CHROMA_URL, authType: "none" })).data.id;
    expect((await call("POST", `/connections/${cid}/databases`, { name: db })).status).toBe(201);
    const profile = await call<{ id: string }>("POST", "/embedding-profiles", {
      name: "fake",
      type: "openai",
      model: "fake-embed-64",
      baseUrl: `http://127.0.0.1:${port}/v1`,
      apiKey: "sk-test",
    });
    expect(profile.status).toBe(201);
    const created = await call("POST", col(), { name: "docs", space: "cosine", profileId: profile.data.id, metadata: { purpose: "test" } });
    expect(created.status).toBe(201);
  });

  afterAll(async () => {
    await call("DELETE", `/connections/${cid}/databases/${db}`);
    embedServer?.close();
  });

  it("reports connection status", async () => {
    const { data } = await call<{ ok: boolean; databases: string[] }>("GET", `/connections/${cid}/status`);
    expect(data.ok).toBe(true);
    expect(data.databases).toContain(db);
  });

  it("does not leak secrets", async () => {
    const { data } = await call<Array<Record<string, unknown>>>("GET", "/embedding-profiles");
    const fake = data.find((p) => p.name === "fake")!;
    expect(fake.apiKey).toBeUndefined();
    expect(fake.hasApiKey).toBe(true);
  });

  it("writes documents, embedding them with the bound profile", async () => {
    const before = embedCalls;
    const { status } = await call("POST", `${col("docs")}/records/write`, {
      mode: "add",
      records: [
        { id: "a", document: "red apples and green apples", metadata: { kind: "fruit", n: 1 } },
        { id: "b", document: "fast cars on the race track", metadata: { kind: "vehicle", n: 2 } },
        { id: "c", document: "apples bananas and pears", metadata: { kind: "fruit", n: 3 } },
      ],
    });
    expect(status).toBe(200);
    expect(embedCalls).toBe(before + 1);

    const { data } = await call<CollectionDetail>("GET", col("docs"));
    expect(data.count).toBe(3);
    expect(data.space).toBe("cosine");
    expect(data.embedding.profileName).toBe("fake");
    expect(data.configuration.embedding_function?.name).toBe("openai");
  });

  it("pages and filters records", async () => {
    const page = await call<GetRecordsResult>("POST", `${col("docs")}/records/get`, { limit: 2, offset: 0 });
    expect(page.data.rows).toHaveLength(2);
    expect(page.data.total).toBe(3);

    const filtered = await call<GetRecordsResult>("POST", `${col("docs")}/records/get`, {
      where: { $and: [{ kind: "fruit" }, { n: { $gt: 1 } }] },
    });
    expect(filtered.data.rows.map((r) => r.id)).toEqual(["c"]);
    expect(filtered.data.total).toBeNull();

    const byDoc = await call<GetRecordsResult>("POST", `${col("docs")}/records/get`, { whereDocument: { $contains: "race" } });
    expect(byDoc.data.rows.map((r) => r.id)).toEqual(["b"]);
  });

  it("searches by text and by record", async () => {
    const text = await call<SearchResult>("POST", `${col("docs")}/search`, { text: "apples", nResults: 3 });
    expect(text.status).toBe(200);
    expect(text.data.hits[0].id).not.toBe("b");
    expect(text.data.hits.at(-1)!.id).toBe("b");
    expect(text.data.hits[0].similarity).toBeCloseTo(1 - text.data.hits[0].distance);

    const similar = await call<SearchResult>("POST", `${col("docs")}/search`, { recordId: "a", nResults: 1 });
    expect(similar.data.hits[0].id).toBe("a");
    expect(similar.data.hits[0].distance).toBeCloseTo(0, 5);
  });

  it("updates metadata without touching the vector, and re-embeds changed documents", async () => {
    const vec = async () =>
      (await call<GetRecordsResult>("POST", `${col("docs")}/records/get`, { ids: ["a"], includeEmbeddings: true })).data.rows[0];

    const original = await vec();
    await call("POST", `${col("docs")}/records/write`, { mode: "update", records: [{ id: "a", metadata: { kind: "fruit", n: null, tag: "x" } }] });
    const metaOnly = await vec();
    expect(metaOnly.metadata).toEqual({ kind: "fruit", tag: "x" });
    expect(metaOnly.embedding).toEqual(original.embedding);

    await call("POST", `${col("docs")}/records/write`, { mode: "update", records: [{ id: "a", document: "a fast race car" }] });
    const reembedded = await vec();
    expect(reembedded.document).toBe("a fast race car");
    expect(reembedded.embedding).not.toEqual(original.embedding);
  });

  it("projects vectors with PCA", async () => {
    const { data } = await call<{ scores: number[][]; sampled: number; dimension: number }>("POST", `${col("docs")}/projection`, { components: 2 });
    expect(data.sampled).toBe(3);
    expect(data.dimension).toBe(64);
    expect(data.scores.every((s) => s.length === 2)).toBe(true);
  });

  it("exports records as JSONL and CSV", async () => {
    const jsonl = await app.request(`/api${col("docs")}/export?format=jsonl&embeddings=1`);
    expect(jsonl.headers.get("content-disposition")).toMatch(/docs\.jsonl/);
    const lines = (await jsonl.text()).trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toHaveLength(3);
    expect(lines.every((l) => l.embedding?.length === 64)).toBe(true);

    const where = encodeURIComponent(JSON.stringify({ kind: "vehicle" }));
    const csv = await (await app.request(`/api${col("docs")}/export?format=csv&where=${where}`)).text();
    const [header, ...rows] = csv.replace(/^﻿/, "").trim().split("\r\n");
    expect(header).toBe("id,document,metadata");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatch(/^b,fast cars on the race track,"\{.*""kind"":""vehicle"".*\}"$/);
  });

  it("blocks writes on read-only connections but still allows reads", async () => {
    const ro = (await call<{ id: string }>("POST", "/connections", { name: "ro", url: CHROMA_URL, authType: "none", readOnly: true })).data.id;
    const roCol = `/connections/${ro}/databases/${db}/collections/docs`;
    expect((await call("POST", `${roCol}/records/get`, { limit: 1 })).status).toBe(200);
    expect((await call("POST", `${roCol}/search`, { recordId: "b", nResults: 1 })).status).toBe(200);
    expect((await call("POST", `${roCol}/records/write`, { mode: "upsert", records: [{ id: "z", embedding: new Array(64).fill(0) }] })).status).toBe(403);
    expect((await call("POST", `${roCol}/records/delete`, { ids: ["a"] })).status).toBe(403);
    expect((await call("DELETE", roCol)).status).toBe(403);
    expect((await call("PATCH", roCol, { name: "docs_ro" })).status).toBe(403);
    expect((await call("PATCH", roCol, { profileId: null })).status).toBe(200);
    expect((await call("POST", `/connections/${ro}/databases`, { name: `${db}_ro` })).status).toBe(403);
    const migrate = await call("POST", "/migrations", {
      source: { connectionId: cid, database: db, collection: "docs" },
      target: { connectionId: ro, database: db, collection: "docs_ro_copy" },
      mode: "create",
    });
    expect(migrate.status).toBe(403);
    await call("DELETE", `/connections/${ro}`);
  });

  it("rejects text search when no embedding is available", async () => {
    await call("POST", col(), { name: "raw_vectors" });
    await call("POST", `${col("raw_vectors")}/records/write`, { mode: "add", records: [{ id: "x", embedding: [1, 0, 0] }] });
    const res = await call<{ error: string }>("POST", `${col("raw_vectors")}/search`, { text: "hello" });
    expect(res.status).toBe(400);
    expect(res.data.error).toMatch(/Embedding/);
    const byVector = await call<SearchResult>("POST", `${col("raw_vectors")}/search`, { embedding: [1, 0, 0], nResults: 1 });
    expect(byVector.data.hits[0].id).toBe("x");
  });

  it("copies a collection with its vectors and configuration", async () => {
    const start = await call<MigrationJob>("POST", "/migrations", {
      source: { connectionId: cid, database: db, collection: "docs" },
      target: { connectionId: cid, database: db, collection: "docs_copy" },
      mode: "create",
      batchSize: 2,
    });
    expect(start.status).toBe(201);
    let job = start.data;
    for (let i = 0; i < 50 && job.state === "running"; i++) {
      await new Promise((r) => setTimeout(r, 100));
      job = (await call<MigrationJob[]>("GET", "/migrations")).data.find((j) => j.id === job.id)!;
    }
    expect(job.state).toBe("done");
    expect(job.copied).toBe(3);

    const copy = await call<CollectionDetail>("GET", col("docs_copy"));
    expect(copy.data.count).toBe(3);
    expect(copy.data.space).toBe("cosine");
    expect(copy.data.configuration.embedding_function?.name).toBe("openai");
  });

  it("renames and deletes collections", async () => {
    expect((await call("PATCH", col("docs_copy"), { name: "docs_renamed", efSearch: 50 })).status).toBe(200);
    const renamed = await call<CollectionDetail>("GET", col("docs_renamed"));
    expect(renamed.data.configuration.hnsw?.ef_search).toBe(50);
    expect((await call("DELETE", col("docs_renamed"))).status).toBe(204);
    expect((await call("GET", col("docs_renamed"))).status).toBe(404);
  });

  it("validates input", async () => {
    const res = await call<{ error: string }>("POST", col(), { name: "x" });
    expect(res.status).toBe(400);
    expect(res.data.error).toMatch(/3/);
  });

  it("computes collection metadata schema", async () => {
    const { status, data } = await call<CollectionSchema>("GET", `${col("docs")}/schema?sample=100`);
    expect(status).toBe(200);
    expect(data.sampled).toBe(3);
    expect(data.total).toBe(3);
    const kind = data.fields.find((f) => f.key === "kind")!;
    expect(kind.count).toBe(3);
    expect(kind.coverage).toBeCloseTo(1);
    expect(kind.types).toContain("string");
  });

  it("exports filtered by ids", async () => {
    const ids = encodeURIComponent(JSON.stringify(["a", "c"]));
    const res = await app.request(`/api${col("docs")}/export?format=jsonl&ids=${ids}`);
    const lines = (await res.text()).trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.map((l) => l.id).sort()).toEqual(["a", "c"]);
  });

  it("batch-updates metadata without changing vectors and truncates collection", async () => {
    const before = (await call<GetRecordsResult>("POST", `${col("docs")}/records/get`, { ids: ["b"], includeEmbeddings: true })).data.rows[0];
    const batch = await call<{ updated: number }>("POST", `${col("docs")}/records/batch-metadata`, {
      where: { kind: "vehicle" },
      set: { batchTag: "v1" },
      unset: ["n"],
    });
    expect(batch.status).toBe(200);
    expect(batch.data.updated).toBe(1);
    const after = (await call<GetRecordsResult>("POST", `${col("docs")}/records/get`, { ids: ["b"], includeEmbeddings: true })).data.rows[0];
    expect(after.metadata).toEqual({ kind: "vehicle", batchTag: "v1" });
    expect(after.embedding).toEqual(before.embedding);

    // Copy to a scratch collection and truncate it
    await call("POST", col(), { name: "to_truncate", space: "cosine" });
    await call("POST", `${col("to_truncate")}/records/write`, {
      mode: "add",
      records: [
        { id: "t1", embedding: [1, 0, 0] },
        { id: "t2", embedding: [0, 1, 0] },
      ],
    });
    const trunc = await call<{ deleted: number }>("POST", `${col("to_truncate")}/records/truncate`);
    expect(trunc.status).toBe(200);
    expect(trunc.data.deleted).toBe(2);
    expect((await call<CollectionDetail>("GET", col("to_truncate"))).data.count).toBe(0);
    await call("DELETE", col("to_truncate"));
  });

  it("re-embeds a collection during migration", async () => {
    const profile2 = (await call<{ id: string }>("POST", "/embedding-profiles", {
      name: "fake-v2",
      type: "openai",
      model: "fake-embed-64-v2",
      baseUrl: (await call<Array<{ name: string; baseUrl?: string }>>("GET", "/embedding-profiles")).data.find((p) => p.name === "fake")!.baseUrl,
      apiKey: "sk-test-2",
    })).data;

    const start = await call<MigrationJob>("POST", "/migrations", {
      source: { connectionId: cid, database: db, collection: "docs" },
      target: { connectionId: cid, database: db, collection: "docs_reembed" },
      mode: "create",
      reembedProfileId: profile2.id,
      batchSize: 2,
    });
    expect(start.status).toBe(201);
    expect(start.data.method).toBe("reembed");
    let job = start.data;
    for (let i = 0; i < 50 && job.state === "running"; i++) {
      await new Promise((r) => setTimeout(r, 100));
      job = (await call<MigrationJob[]>("GET", "/migrations")).data.find((j) => j.id === job.id)!;
    }
    expect(job.state).toBe("done");
    expect(job.copied).toBe(3);

    const target = await call<CollectionDetail>("GET", col("docs_reembed"));
    expect(target.data.count).toBe(3);
    expect(target.data.embedding.profileId).toBe(profile2.id);
    await call("DELETE", col("docs_reembed"));
  });

  it("exports collection configuration as JSON and attachment", async () => {
    const res = await app.request(`/api${col("docs")}/config/export`);
    expect(res.status).toBe(200);
    const cfg = (await res.json()) as ExportedCollectionConfig;
    expect(cfg.version).toBe(1);
    expect(cfg.name).toBe("docs");
    expect(cfg.space).toBe("cosine");
    expect(cfg.metadata).toEqual({ purpose: "test" });
    expect(cfg.configuration.embedding_function?.name).toBe("openai");
    expect(cfg.embedding.profileName).toBe("fake");

    const dl = await app.request(`/api${col("docs")}/config/export?download=1`);
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-disposition")).toMatch(/attachment; filename\*=UTF-8''docs-config\.json/);
  });
});

describe("Config export/import and local model status", () => {
  it("exports masked config and imports without duplicates", async () => {
    const dir1 = mkdtempSync(join(tmpdir(), "chromadb-gui-cfg1-"));
    const dir2 = mkdtempSync(join(tmpdir(), "chromadb-gui-cfg2-"));
    const store1 = new ConfigStore(dir1);
    const store2 = new ConfigStore(dir2);
    const app1 = createApp(store1).app;
    const app2 = createApp(store2).app;

    const conn = (await (
      await app1.request("/api/connections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "prod", url: "http://localhost:8010", authType: "bearer", credentials: "secret-token", readOnly: true }),
      })
    ).json()) as { id: string };
    const prof = (await (
      await app1.request("/api/embedding-profiles", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "gem", type: "gemini", model: "gemini-embedding-001", apiKey: "gem-secret" }),
      })
    ).json()) as { id: string };
    store1.setBinding(conn.id, "col-uuid-1", prof.id);

    const exported = (await (await app1.request("/api/settings/export-config")).json()) as ExportedConfig;
    expect(exported.includesSecrets).toBe(false);
    expect(exported.scope).toBe("all");
    expect(exported.connections).toHaveLength(1);
    expect(exported.connections[0].credentials).toBeUndefined();
    expect(exported.connections[0].hasCredentials).toBe(true);
    expect(exported.embeddingProfiles).toHaveLength(1);
    expect(exported.embeddingProfiles[0].apiKey).toBeUndefined();
    expect(exported.embeddingProfiles[0].hasApiKey).toBe(true);
    expect(exported.bindings).toEqual({ [`${conn.id}/col-uuid-1`]: prof.id });

    const imp1 = (await (
      await app2.request("/api/settings/import-config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(exported),
      })
    ).json()) as ImportConfigResult;
    expect(imp1).toEqual({ importedConnections: 1, importedProfiles: 1, importedBindings: 1, skipped: 0 });
    const newConn = store2.allConnections()[0];
    const newProf = store2.allUserProfiles()[0];
    expect(newConn.credentials).toBeUndefined();
    expect(newProf.apiKey).toBeUndefined();
    expect(store2.getBinding(newConn.id, "col-uuid-1")).toBe(newProf.id);

    const imp2 = (await (
      await app2.request("/api/settings/import-config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(exported),
      })
    ).json()) as ImportConfigResult;
    expect(imp2).toEqual({ importedConnections: 0, importedProfiles: 0, importedBindings: 0, skipped: 2 });

    const lm = (await (await app2.request("/api/settings/local-model")).json()) as LocalModelStatus;
    expect(lm.cached).toBe(false);
    expect(lm.sizeBytes).toBe(0);
  });

  it("supports exporting secrets, download headers, and single connection/profile export", async () => {
    const dir1 = mkdtempSync(join(tmpdir(), "chromadb-gui-cfg3-"));
    const dir2 = mkdtempSync(join(tmpdir(), "chromadb-gui-cfg4-"));
    const store1 = new ConfigStore(dir1);
    const store2 = new ConfigStore(dir2);
    const app1 = createApp(store1).app;
    const app2 = createApp(store2).app;

    const conn = (await (
      await app1.request("/api/connections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "cloud prod", url: "https://api.trychroma.com", authType: "x-chroma-token", credentials: "tok-123" }),
      })
    ).json()) as { id: string };
    const prof = (await (
      await app1.request("/api/embedding-profiles", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "my openai", type: "openai", model: "text-embedding-3-small", apiKey: "sk-live-xyz" }),
      })
    ).json()) as { id: string };
    store1.setBinding(conn.id, "col-99", prof.id);

    // Full download with secrets
    const dlRes = await app1.request("/api/settings/export-config?includeSecrets=1&download=1");
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get("content-disposition")).toMatch(/attachment; filename\*=UTF-8''chromadb-gui-config-.*-with-secrets\.json/);
    const full = (await dlRes.json()) as ExportedConfig;
    expect(full.includesSecrets).toBe(true);
    expect(full.connections[0].credentials).toBe("tok-123");
    expect(full.embeddingProfiles[0].apiKey).toBe("sk-live-xyz");

    // Import full backup with secrets into fresh store
    const imp = (await (
      await app2.request("/api/settings/import-config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(full),
      })
    ).json()) as ImportConfigResult;
    expect(imp).toEqual({ importedConnections: 1, importedProfiles: 1, importedBindings: 1, skipped: 0 });
    expect(store2.allConnections()[0].credentials).toBe("tok-123");
    expect(store2.allUserProfiles()[0].apiKey).toBe("sk-live-xyz");

    // Single connection export (masked by default + attachment filename)
    const connDl = await app1.request(`/api/settings/export-config?connectionId=${conn.id}&download=1`);
    expect(connDl.status).toBe(200);
    expect(connDl.headers.get("content-disposition")).toMatch(/chromadb-connection-cloud-prod\.json/);
    const singleConn = (await connDl.json()) as ExportedConfig;
    expect(singleConn.scope).toBe("connection");
    expect(singleConn.connections).toHaveLength(1);
    expect(singleConn.connections[0].credentials).toBeUndefined();
    expect(singleConn.embeddingProfiles).toHaveLength(0);
    expect(singleConn.bindings).toEqual({ [`${conn.id}/col-99`]: prof.id });

    // Single profile export (with secrets)
    const profDl = await app1.request(`/api/settings/export-config?profileId=${prof.id}&includeSecrets=1&download=1`);
    expect(profDl.status).toBe(200);
    expect(profDl.headers.get("content-disposition")).toMatch(/chromadb-embedding-my-openai-with-secrets\.json/);
    const singleProf = (await profDl.json()) as ExportedConfig;
    expect(singleProf.scope).toBe("profile");
    expect(singleProf.connections).toHaveLength(0);
    expect(singleProf.embeddingProfiles).toHaveLength(1);
    expect(singleProf.embeddingProfiles[0].apiKey).toBe("sk-live-xyz");

    // Builtin profile and nonexistent IDs return proper errors
    expect((await app1.request("/api/settings/export-config?profileId=default")).status).toBe(400);
    expect((await app1.request("/api/settings/export-config?connectionId=missing")).status).toBe(404);
    expect((await app1.request(`/api/settings/export-config?connectionId=${conn.id}&profileId=${prof.id}`)).status).toBe(400);
  });
});
