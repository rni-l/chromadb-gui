import type { CollectionRef, MigrationJob } from "@shared/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowRightLeft, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { MigrationProgress, ReembedPicker, SourcePicker, TargetPicker } from "@/components/CopyCollectionDialog";
import { Button, Empty, ErrorBox, Field, Select } from "@/components/ui";
import { PageHeader } from "@/layout/AppShell";
import { api } from "@/lib/api";
import { keys, useCollections, useConnections, useDatabases } from "@/lib/queries";
import { cn, fmtNum } from "@/lib/utils";

type ScopeMode = "collection" | "database";

export function MigrationsPage() {
  const { data: connections } = useConnections();
  const first = connections?.[0]?.id ?? "";
  const firstWritable = connections?.find((c) => !c.readOnly)?.id ?? first;
  const [scope, setScope] = useState<ScopeMode>("collection");
  const [source, setSource] = useState<CollectionRef>({ connectionId: "", database: "", collection: "" });
  const [target, setTarget] = useState<CollectionRef>({ connectionId: "", database: "", collection: "" });
  const [selectedCols, setSelectedCols] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<"create" | "append">("create");
  const [reembedProfileId, setReembedProfileId] = useState("");
  const qc = useQueryClient();

  useEffect(() => {
    if (first && !source.connectionId) {
      setSource((s) => ({ ...s, connectionId: first }));
      setTarget((t) => ({ ...t, connectionId: firstWritable }));
    }
  }, [first, firstWritable, source.connectionId]);

  // Suggest a target name once a source collection is picked.
  useEffect(() => {
    if (source.collection) setTarget((t) => ({ ...t, collection: t.collection || `${source.collection}_copy` }));
  }, [source.collection]);

  const { data: srcDbs } = useDatabases(scope === "database" ? source.connectionId || undefined : undefined);
  const { data: dstDbs } = useDatabases(scope === "database" ? target.connectionId || undefined : undefined);
  const { data: srcCols } = useCollections(scope === "database" ? source.connectionId || undefined : undefined, scope === "database" ? source.database || undefined : undefined);

  useEffect(() => {
    if (scope === "database" && srcCols) {
      setSelectedCols(new Set(srcCols.map((c) => c.name)));
    }
  }, [scope, srcCols]);

  const { data: jobs } = useQuery({
    queryKey: keys.migrations,
    queryFn: api.migrations.list,
    refetchInterval: (q) => (q.state.data?.some((j) => j.state === "running") ? 800 : false),
  });

  const startSingle = useMutation({
    mutationFn: () =>
      api.migrations.start({
        source,
        target,
        mode,
        ...(reembedProfileId ? { reembedProfileId } : {}),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.migrations }),
  });

  const startDatabase = useMutation({
    mutationFn: () =>
      api.migrations.startDatabase({
        source: { connectionId: source.connectionId, database: source.database },
        target: { connectionId: target.connectionId, database: target.database },
        collections: [...selectedCols],
        mode,
        ...(reembedProfileId ? { reembedProfileId } : {}),
      }),
    onSuccess: (created) => {
      toast.success(`已启动 ${created.length} 个集合迁移任务`);
      qc.invalidateQueries({ queryKey: keys.migrations });
    },
  });

  const clearHistory = useMutation({
    mutationFn: api.migrations.clearHistory,
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.migrations }),
  });

  const nameOf = (id: string) => connections?.find((c) => c.id === id)?.name ?? id.slice(0, 8);
  const hasFinished = Boolean(jobs?.some((j) => j.state !== "running"));

  const toggleCol = (name: string) =>
    setSelectedCols((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="迁移 / 复制" subtitle="在集合、数据库与连接之间复制数据（保留原始向量或换模型重算），例如本地 → Chroma Cloud" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-6 p-6">
          {!connections?.length ? (
            <Empty icon={<ArrowRightLeft />} title="还没有连接">先在左侧添加连接。</Empty>
          ) : (
            <section className="space-y-4 rounded-xl border border-border bg-panel p-5">
              <div className="inline-grid grid-cols-2 gap-1 rounded-lg bg-sunken p-1">
                {(
                  [
                    ["collection", "单集合迁移"],
                    ["database", "整库迁移"],
                  ] as const
                ).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setScope(m)}
                    className={cn("h-7 rounded-md px-4 text-xs font-medium text-muted", scope === m && "bg-panel text-fg shadow-sm")}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {scope === "collection" ? (
                <>
                  <div>
                    <div className="mb-2 text-xs font-semibold text-muted">源集合</div>
                    <SourcePicker value={source} onChange={setSource} />
                  </div>
                  <div className="flex justify-center text-subtle">
                    <ArrowDown className="size-4" />
                  </div>
                  <div>
                    <div className="mb-2 text-xs font-semibold text-muted">目标</div>
                    <TargetPicker value={target} onChange={setTarget} />
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="源连接">
                      <Select
                        value={source.connectionId}
                        onChange={(e) => setSource({ connectionId: e.target.value, database: "", collection: "" })}
                      >
                        {connections.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="源数据库">
                      <Select value={source.database} onChange={(e) => setSource({ ...source, database: e.target.value, collection: "" })}>
                        <option value="" disabled>
                          选择…
                        </option>
                        {srcDbs?.map((d) => (
                          <option key={d.name} value={d.name}>
                            {d.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>

                  {srcCols ? (
                    <div className="space-y-2 rounded-lg border border-border bg-sunken/60 p-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-muted">
                          选择要迁移的集合（{selectedCols.size} / {srcCols.length}）
                        </span>
                        <div className="flex gap-2 text-[11px]">
                          <button type="button" onClick={() => setSelectedCols(new Set(srcCols.map((c) => c.name)))} className="text-accent-text hover:underline">
                            全选
                          </button>
                          <button type="button" onClick={() => setSelectedCols(new Set())} className="text-muted hover:text-fg">
                            清空
                          </button>
                        </div>
                      </div>
                      {srcCols.length ? (
                        <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
                          {srcCols.map((c) => (
                            <label key={c.id} className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-border bg-panel px-2 py-1 text-xs">
                              <input type="checkbox" checked={selectedCols.has(c.name)} onChange={() => toggleCol(c.name)} className="accent-[var(--accent)]" />
                              <span className="font-mono">{c.name}</span>
                              <span className="text-[10.5px] text-subtle tabular-nums">{fmtNum(c.count)}</span>
                            </label>
                          ))}
                        </div>
                      ) : (
                        <div className="text-xs text-subtle">该数据库下没有集合</div>
                      )}
                    </div>
                  ) : null}

                  <div className="flex justify-center text-subtle">
                    <ArrowDown className="size-4" />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <Field label="目标连接">
                      <Select value={target.connectionId} onChange={(e) => setTarget({ ...target, connectionId: e.target.value, database: "" })}>
                        {connections.map((c) => (
                          <option key={c.id} value={c.id} disabled={c.readOnly}>
                            {c.name}
                            {c.readOnly ? "（只读）" : ""}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="目标数据库">
                      <Select value={target.database} onChange={(e) => setTarget({ ...target, database: e.target.value })}>
                        <option value="" disabled>
                          选择…
                        </option>
                        {dstDbs?.map((d) => (
                          <option key={d.name} value={d.name}>
                            {d.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                </>
              )}

              <div className="grid gap-3 md:grid-cols-2">
                <Field label="目标已存在时">
                  <Select value={mode} onChange={(e) => setMode(e.target.value as "create" | "append")}>
                    <option value="create">报错（只创建新集合）</option>
                    <option value="append">合并写入（upsert）</option>
                  </Select>
                </Field>
                <ReembedPicker value={reembedProfileId} onChange={setReembedProfileId} />
              </div>

              <div className="flex justify-end">
                {scope === "collection" ? (
                  <Button
                    variant="primary"
                    onClick={() => startSingle.mutate()}
                    loading={startSingle.isPending}
                    disabled={!source.collection || !target.database || target.collection.trim().length < 3}
                  >
                    开始迁移
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    onClick={() => startDatabase.mutate()}
                    loading={startDatabase.isPending}
                    disabled={
                      !source.database ||
                      !target.database ||
                      !selectedCols.size ||
                      (source.connectionId === target.connectionId && source.database === target.database)
                    }
                  >
                    迁移选中的 {selectedCols.size} 个集合
                  </Button>
                )}
              </div>
              <ErrorBox error={startSingle.error ?? startDatabase.error} />
            </section>
          )}

          {jobs?.length ? (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">任务记录（已持久化）</h3>
                {hasFinished ? (
                  <Button variant="ghost" size="sm" onClick={() => clearHistory.mutate()} loading={clearHistory.isPending}>
                    <Trash2 /> 清空已结束记录
                  </Button>
                ) : null}
              </div>
              {jobs.map((j) => (
                <JobRow key={j.id} job={j} nameOf={nameOf} />
              ))}
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function JobRow({ job, nameOf }: { job: MigrationJob; nameOf: (id: string) => string }) {
  const { source: s, target: t } = job.input;
  return (
    <div className="space-y-3 rounded-xl border border-border bg-panel p-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-mono">
          {nameOf(s.connectionId)} / {s.database} / <b>{s.collection}</b>
        </span>
        <ArrowRightLeft className="size-3.5 text-subtle" />
        {job.state === "done" ? (
          <Link to={`/c/${t.connectionId}/${encodeURIComponent(t.database)}/${encodeURIComponent(t.collection)}`} className="font-mono text-accent-text hover:underline">
            {nameOf(t.connectionId)} / {t.database} / <b>{t.collection}</b>
          </Link>
        ) : (
          <span className="font-mono">
            {nameOf(t.connectionId)} / {t.database} / <b>{t.collection}</b>
          </span>
        )}
        <span className="ml-auto text-subtle">{new Date(job.startedAt).toLocaleString()}</span>
        {job.state === "running" ? (
          <Button size="sm" variant="outline" onClick={() => api.migrations.cancel(job.id)}>
            取消
          </Button>
        ) : null}
      </div>
      <MigrationProgress job={job} />
    </div>
  );
}
