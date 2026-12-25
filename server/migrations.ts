// Copy a collection to another name / database / connection, keeping the stored
// vectors (default) or re-embedding documents with a chosen profile. Same-database
// vector copies try Chroma's `fork` first, which is instant on Chroma Cloud.

import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  CollectionConfigurationJson,
  CollectionInfo,
  DatabaseMigrationInput,
  EmbeddingProfile,
  MigrationInput,
  MigrationJob,
} from "../shared/types.ts";
import { ChromaHttpError } from "./chroma-rest.ts";
import type { ConfigStore } from "./config-store.ts";
import { type ConnectionPool, isCloud } from "./context.ts";
import { createEmbedder, toChromaEf } from "./embeddings.ts";

interface Running {
  job: MigrationJob;
  abort: AbortController;
}

const MAX_HISTORY = 50;
const MAX_CONCURRENT_BATCH = 2;

export class MigrationManager {
  private jobs = new Map<string, Running>();
  private historyFile: string;
  readonly events = new EventEmitter();

  constructor(
    private pool: ConnectionPool,
    private store: ConfigStore,
  ) {
    this.events.setMaxListeners(100);
    this.historyFile = join(store.dir, "migrations.json");
    this.loadHistory();
  }

  private loadHistory() {
    if (!existsSync(this.historyFile)) return;
    try {
      const saved = JSON.parse(readFileSync(this.historyFile, "utf8")) as MigrationJob[];
      if (!Array.isArray(saved)) return;
      let dirty = false;
      for (const job of saved.slice(0, MAX_HISTORY)) {
        if (job.state === "running") {
          job.state = "cancelled";
          job.finishedAt = Date.now();
          job.error = "服务已重启";
          dirty = true;
        }
        this.jobs.set(job.id, { job, abort: new AbortController() });
      }
      if (dirty) this.saveHistory();
    } catch {
      /* ignore corrupt history */
    }
  }

  private saveHistory() {
    try {
      const recent = this.list().slice(0, MAX_HISTORY);
      const tmp = `${this.historyFile}.tmp`;
      writeFileSync(tmp, JSON.stringify(recent, null, 2), { mode: 0o600 });
      renameSync(tmp, this.historyFile);
    } catch {
      /* non-fatal */
    }
  }

  list(): MigrationJob[] {
    return [...this.jobs.values()].map((r) => r.job).sort((a, b) => b.startedAt - a.startedAt);
  }

  get(id: string) {
    return this.jobs.get(id)?.job;
  }

  cancel(id: string) {
    const r = this.jobs.get(id);
    if (r?.job.state === "running") r.abort.abort();
  }

  clearHistory() {
    for (const [id, r] of this.jobs.entries()) {
      if (r.job.state !== "running") this.jobs.delete(id);
    }
    this.saveHistory();
  }

  private createJob(input: MigrationInput): Running {
    const job: MigrationJob = {
      id: randomUUID(),
      input,
      state: "running",
      copied: 0,
      total: 0,
      method: input.reembedProfileId ? "reembed" : "copy",
      startedAt: Date.now(),
    };
    const running = { job, abort: new AbortController() };
    this.jobs.set(job.id, running);
    return running;
  }

  private launch(running: Running): Promise<void> {
    return this.run(running).then(
      () => this.finish(running.job, "done"),
      (e) => this.finish(running.job, running.abort.signal.aborted ? "cancelled" : "error", (e as Error).message),
    );
  }

  start(input: MigrationInput): MigrationJob {
    const running = this.createJob(input);
    void this.launch(running);
    return running.job;
  }

  startBatch(input: DatabaseMigrationInput): MigrationJob[] {
    const runners = input.collections.map((collection) =>
      this.createJob({
        source: { ...input.source, collection },
        target: { ...input.target, collection },
        mode: input.mode,
        reembedProfileId: input.reembedProfileId,
        batchSize: input.batchSize,
      }),
    );
    let next = 0;
    const workers = Array.from({ length: Math.min(MAX_CONCURRENT_BATCH, runners.length) }, async () => {
      while (next < runners.length) {
        const current = runners[next++];
        if (current.abort.signal.aborted) {
          this.finish(current.job, "cancelled", "已取消");
          continue;
        }
        await this.launch(current);
      }
    });
    void Promise.all(workers);
    return runners.map((r) => r.job);
  }

  private emit(job: MigrationJob) {
    this.events.emit(job.id, { ...job });
  }

  private finish(job: MigrationJob, state: MigrationJob["state"], error?: string) {
    Object.assign(job, { state, finishedAt: Date.now(), error });
    this.emit(job);
    this.saveHistory();
  }

  private async run({ job, abort }: Running) {
    const { source, target, mode, reembedProfileId } = job.input;
    const reembedProfile = reembedProfileId ? this.store.getProfile(reembedProfileId) : undefined;
    if (reembedProfileId && !reembedProfile) throw new Error("目标 Embedding 配置不存在");

    const batchSize = job.input.batchSize ?? (reembedProfile ? 100 : 300);
    const src = await this.pool.get(source.connectionId);
    const dst = await this.pool.get(target.connectionId);
    const srcInfo = await src.rest.getCollection(src.tenant, source.database, source.collection);
    job.total = await src.rest.count(src.tenant, source.database, srcInfo.id, abort.signal);
    this.emit(job);

    const sameDb = source.connectionId === target.connectionId && source.database === target.database;
    if (sameDb && source.collection === target.collection) throw new Error("源和目标不能是同一个集合");

    if (sameDb && mode === "create" && !reembedProfile) {
      try {
        await src.rest.forkCollection(src.tenant, source.database, srcInfo.id, target.collection);
        job.method = "fork";
        job.copied = job.total;
        return;
      } catch (e) {
        if (!(e instanceof ChromaHttpError) || /exist/i.test(e.message)) throw e;
        // fork unsupported (local Chroma) → fall back to copying
      }
    }

    let targetInfo: CollectionInfo | undefined;
    if (mode === "append") {
      targetInfo = await dst.rest.getCollection(dst.tenant, target.database, target.collection).catch((e) => {
        if (e instanceof ChromaHttpError && e.status === 404) return undefined;
        throw e;
      });
    }
    targetInfo ??= await dst.rest.createCollection(dst.tenant, target.database, {
      name: target.collection,
      metadata: srcInfo.metadata,
      configuration: copyableConfig(srcInfo.configuration, isCloud(dst.conn), reembedProfile),
    });

    if (reembedProfile && reembedProfile.type !== "default") {
      this.store.setBinding(target.connectionId, targetInfo.id, reembedProfile.id);
    }

    const embedder = reembedProfile ? createEmbedder(reembedProfile, this.store.getSettings()) : null;

    for (let offset = 0; offset < job.total; offset += batchSize) {
      if (abort.signal.aborted) throw new Error("已取消");
      const page = await src.rest.get(
        src.tenant,
        source.database,
        srcInfo.id,
        {
          offset,
          limit: batchSize,
          include: embedder ? ["documents", "metadatas", "uris"] : ["embeddings", "documents", "metadatas", "uris"],
        },
        abort.signal,
      );
      if (!page.ids.length) break;

      let embeddings = page.embeddings ?? undefined;
      if (embedder) {
        const docs = page.documents ?? [];
        if (docs.length !== page.ids.length || docs.some((d) => typeof d !== "string")) {
          throw new Error("源集合包含缺少 document 文本的记录，无法使用目标模型重新计算向量");
        }
        embeddings = await embedder.generate(docs as string[]);
        if (abort.signal.aborted) throw new Error("已取消");
      }

      await dst.rest.write(
        dst.tenant,
        target.database,
        targetInfo.id,
        "upsert",
        {
          ids: page.ids,
          embeddings,
          documents: page.documents ?? undefined,
          metadatas: page.metadatas ?? undefined,
          uris: page.uris?.some((u) => u) ? page.uris : undefined,
        },
        abort.signal,
      );
      job.copied += page.ids.length;
      this.emit(job);
    }
  }
}

/** Index + EF settings that are valid to pass on create (drops server-derived fields). */
function copyableConfig(
  cfg: CollectionConfigurationJson,
  toCloud: boolean,
  reembedProfile?: EmbeddingProfile,
): CollectionConfigurationJson {
  const index = cfg.hnsw ?? cfg.spann ?? {};
  const pick = {
    space: index.space as "l2" | "cosine" | "ip" | undefined,
    ef_construction: index.ef_construction as number | undefined,
    ef_search: index.ef_search as number | undefined,
    max_neighbors: index.max_neighbors as number | undefined,
  };
  const out: CollectionConfigurationJson = toCloud ? { spann: pick } : { hnsw: pick };
  if (reembedProfile) out.embedding_function = toChromaEf(reembedProfile);
  else if (cfg.embedding_function?.type === "known") out.embedding_function = cfg.embedding_function;
  return out;
}
