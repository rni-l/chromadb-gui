import type {
  AppSettings,
  BatchMetadataInput,
  CollectionDetail,
  CollectionInfo,
  CollectionSchema,
  ConnectionInput,
  ConnectionPublic,
  ConnectionStatus,
  CreateCollectionInput,
  DatabaseInfo,
  DatabaseMigrationInput,
  DeleteRecordsInput,
  EmbeddingProfileInput,
  EmbeddingProfilePublic,
  ExportedCollectionConfig,
  ExportedConfig,
  GetRecordsInput,
  GetRecordsResult,
  ImportConfigResult,
  LocalModelStatus,
  MigrationInput,
  MigrationJob,
  OllamaModelInfo,
  ProjectionInput,
  ProjectionResult,
  SearchInput,
  SearchResult,
  UpdateCollectionInput,
  WriteRecordsInput,
} from "@shared/types";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const msg = (data as { error?: string } | null)?.error ?? (typeof data === "string" && data ? data : res.statusText);
    throw new ApiError(res.status, msg);
  }
  return data as T;
}

const enc = encodeURIComponent;
const col = (cid: string, db: string, name?: string) =>
  `/connections/${enc(cid)}/databases/${enc(db)}/collections${name ? `/${enc(name)}` : ""}`;

export type CollectionWithCount = CollectionInfo & { count: number | null };

export const api = {
  connections: {
    list: () => request<ConnectionPublic[]>("GET", "/connections"),
    create: (input: ConnectionInput) => request<ConnectionPublic>("POST", "/connections", input),
    update: (id: string, input: ConnectionInput) => request<ConnectionPublic>("PUT", `/connections/${enc(id)}`, input),
    remove: (id: string) => request<void>("DELETE", `/connections/${enc(id)}`),
    test: (input: ConnectionInput) => request<ConnectionStatus>("POST", "/connections/test", input),
    status: (id: string) => request<ConnectionStatus>("GET", `/connections/${enc(id)}/status`),
    createTenant: (id: string, name: string) => request<{ name: string }>("POST", `/connections/${enc(id)}/tenants`, { name }),
    switchTenant: (id: string, tenant?: string) => request<ConnectionPublic>("PUT", `/connections/${enc(id)}/tenant`, { tenant }),
  },
  databases: {
    list: (cid: string) => request<DatabaseInfo[]>("GET", `/connections/${enc(cid)}/databases`),
    create: (cid: string, name: string) => request<void>("POST", `/connections/${enc(cid)}/databases`, { name }),
    remove: (cid: string, db: string) => request<void>("DELETE", `/connections/${enc(cid)}/databases/${enc(db)}`),
  },
  collections: {
    list: (cid: string, db: string) => request<CollectionWithCount[]>("GET", `${col(cid, db)}?counts=1`),
    get: (cid: string, db: string, name: string) => request<CollectionDetail>("GET", col(cid, db, name)),
    create: (cid: string, db: string, input: CreateCollectionInput) => request<CollectionInfo>("POST", col(cid, db), input),
    update: (cid: string, db: string, name: string, input: UpdateCollectionInput) =>
      request<CollectionInfo>("PATCH", col(cid, db, name), input),
    remove: (cid: string, db: string, name: string) => request<void>("DELETE", col(cid, db, name)),
    schema: (cid: string, db: string, name: string, sample = 500) =>
      request<CollectionSchema>("GET", `${col(cid, db, name)}/schema?sample=${sample}`),
    exportConfig: (cid: string, db: string, name: string) =>
      request<ExportedCollectionConfig>("GET", `${col(cid, db, name)}/config/export`),
    exportConfigUrl: (cid: string, db: string, name: string, download = true) =>
      `/api${col(cid, db, name)}/config/export${download ? "?download=1" : ""}`,
  },
  records: {
    get: (cid: string, db: string, name: string, input: GetRecordsInput, signal?: AbortSignal) =>
      request<GetRecordsResult>("POST", `${col(cid, db, name)}/records/get`, input, signal),
    write: (cid: string, db: string, name: string, input: WriteRecordsInput) =>
      request<{ written: number }>("POST", `${col(cid, db, name)}/records/write`, input),
    remove: (cid: string, db: string, name: string, input: DeleteRecordsInput) =>
      request<{ deleted: number | null }>("POST", `${col(cid, db, name)}/records/delete`, input),
    batchMetadata: (cid: string, db: string, name: string, input: BatchMetadataInput) =>
      request<{ updated: number }>("POST", `${col(cid, db, name)}/records/batch-metadata`, input),
    truncate: (cid: string, db: string, name: string) =>
      request<{ deleted: number }>("POST", `${col(cid, db, name)}/records/truncate`),
  },
  /** Download URL for a streamed JSONL / CSV export of the records matching `filters`. */
  exportUrl: (
    cid: string,
    db: string,
    name: string,
    opts: { format: "jsonl" | "csv"; embeddings: boolean; ids?: string[] | null; where?: unknown; whereDocument?: unknown },
  ) => {
    const q = new URLSearchParams({ format: opts.format, embeddings: opts.embeddings ? "1" : "0" });
    if (opts.ids?.length) q.set("ids", JSON.stringify(opts.ids));
    if (opts.where) q.set("where", JSON.stringify(opts.where));
    if (opts.whereDocument) q.set("whereDocument", JSON.stringify(opts.whereDocument));
    return `/api${col(cid, db, name)}/export?${q}`;
  },
  search: (cid: string, db: string, name: string, input: SearchInput) =>
    request<SearchResult>("POST", `${col(cid, db, name)}/search`, input),
  projection: (cid: string, db: string, name: string, input: ProjectionInput, signal?: AbortSignal) =>
    request<ProjectionResult>("POST", `${col(cid, db, name)}/projection`, input, signal),
  profiles: {
    list: () => request<EmbeddingProfilePublic[]>("GET", "/embedding-profiles"),
    create: (input: EmbeddingProfileInput) => request<EmbeddingProfilePublic>("POST", "/embedding-profiles", input),
    update: (id: string, input: EmbeddingProfileInput) =>
      request<EmbeddingProfilePublic>("PUT", `/embedding-profiles/${enc(id)}`, input),
    remove: (id: string) => request<void>("DELETE", `/embedding-profiles/${enc(id)}`),
    test: (input: EmbeddingProfileInput) =>
      request<{ ok: boolean; dimension?: number; latencyMs: number; sample?: number[]; error?: string }>(
        "POST",
        "/embedding-profiles/test",
        input,
      ),
    ollamaModels: (baseUrl?: string) =>
      request<{ models: OllamaModelInfo[] }>("POST", "/embedding-profiles/ollama-models", { baseUrl }),
  },
  settings: {
    get: () => request<AppSettings>("GET", "/settings"),
    save: (s: AppSettings) => request<AppSettings>("PUT", "/settings", s),
    localModel: () => request<LocalModelStatus>("GET", "/settings/local-model"),
    downloadLocalModel: () => request<LocalModelStatus & { dimension: number; latencyMs: number }>("POST", "/settings/local-model/download"),
    clearLocalModel: () => request<LocalModelStatus>("DELETE", "/settings/local-model"),
    exportConfig: (opts?: { includeSecrets?: boolean; connectionId?: string; profileId?: string }) => {
      const q = new URLSearchParams();
      if (opts?.includeSecrets) q.set("includeSecrets", "1");
      if (opts?.connectionId) q.set("connectionId", opts.connectionId);
      if (opts?.profileId) q.set("profileId", opts.profileId);
      const qs = q.toString();
      return request<ExportedConfig>("GET", `/settings/export-config${qs ? `?${qs}` : ""}`);
    },
    exportConfigUrl: (opts?: { includeSecrets?: boolean; connectionId?: string; profileId?: string; download?: boolean }) => {
      const q = new URLSearchParams();
      if (opts?.includeSecrets) q.set("includeSecrets", "1");
      if (opts?.connectionId) q.set("connectionId", opts.connectionId);
      if (opts?.profileId) q.set("profileId", opts.profileId);
      if (opts?.download !== false) q.set("download", "1");
      const qs = q.toString();
      return `/api/settings/export-config${qs ? `?${qs}` : ""}`;
    },
    importConfig: (data: unknown) => request<ImportConfigResult>("POST", "/settings/import-config", data),
  },
  migrations: {
    list: () => request<MigrationJob[]>("GET", "/migrations"),
    start: (input: MigrationInput) => request<MigrationJob>("POST", "/migrations", input),
    startDatabase: (input: DatabaseMigrationInput) => request<MigrationJob[]>("POST", "/migrations/database", input),
    clearHistory: () => request<void>("DELETE", "/migrations/history"),
    cancel: (id: string) => request<void>("POST", `/migrations/${enc(id)}/cancel`),
    events: (id: string) => new EventSource(`/api/migrations/${enc(id)}/events`),
  },
};
