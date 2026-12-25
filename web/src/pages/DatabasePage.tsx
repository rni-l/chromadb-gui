import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ArrowUpDown, Building2, ChevronDown, Copy, Database, Download, Eraser, Layers, MoreHorizontal, Plus, RefreshCw, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { triggerDownload } from "@/components/ConfigTransfer";
import { CopyCollectionDialog } from "@/components/CopyCollectionDialog";
import { CreateCollectionDialog } from "@/components/CreateCollectionDialog";
import { confirm } from "@/components/confirm";
import { Badge, Button, Dialog, Empty, ErrorBox, Field, Input, Menu, MenuItem, MenuSeparator, Spinner } from "@/components/ui";
import { PageHeader } from "@/layout/AppShell";
import { api } from "@/lib/api";
import { keys, useCollections, useConnections, useDatabases, useInvalidateCollection, useReadOnly } from "@/lib/queries";
import { fmtNum } from "@/lib/utils";

type SortKey = "name" | "count" | "dimension";

export function DatabasePage() {
  // react-router already decodes params
  const { cid = "", db = "" } = useParams();
  const { data: connections } = useConnections();
  const conn = connections?.find((c) => c.id === cid);
  const { data: dbs } = useDatabases(cid);
  const { data: cols, isLoading, error, refetch, isFetching } = useCollections(cid, db);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "name", dir: "asc" });
  const [creating, setCreating] = useState(false);
  const [copyTarget, setCopyTarget] = useState<string | null>(null);
  const readOnly = useReadOnly(cid);
  const [newDb, setNewDb] = useState(false);
  const [tenantOpen, setTenantOpen] = useState(false);
  const qc = useQueryClient();
  const invalidate = useInvalidateCollection();
  const navigate = useNavigate();

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "name" ? "asc" : "desc" }));

  const filtered = useMemo(() => {
    const list = (cols ?? []).filter((c) => c.name.toLowerCase().includes(q.toLowerCase()));
    const mul = sort.dir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sort.key === "name") return a.name.localeCompare(b.name) * mul;
      if (sort.key === "count") return ((a.count ?? -1) - (b.count ?? -1)) * mul;
      return ((a.dimension ?? -1) - (b.dimension ?? -1)) * mul;
    });
  }, [cols, q, sort]);
  const totalRecords = cols?.reduce((s, c) => s + (c.count ?? 0), 0) ?? 0;

  const dropDb = useMutation({
    mutationFn: () => api.databases.remove(cid, db),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.databases(cid) });
      toast.success(`数据库「${db}」已删除`);
      navigate(`/c/${cid}`);
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const truncateCol = useMutation({
    mutationFn: (name: string) => api.records.truncate(cid, db, name),
    onSuccess: (r, name) => {
      toast.success(`已清空集合「${name}」（共删除 ${fmtNum(r.deleted)} 条）`);
      invalidate(cid, db, name);
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const removeCol = useMutation({
    mutationFn: (name: string) => api.collections.remove(cid, db, name),
    onSuccess: (_r, name) => {
      toast.success(`集合「${name}」已删除`);
      invalidate(cid, db);
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const SortIcon = ({ k }: { k: SortKey }) =>
    sort.key !== k ? (
      <ArrowUpDown className="size-3 text-subtle" />
    ) : sort.dir === "asc" ? (
      <ArrowUp className="size-3 text-accent-text" />
    ) : (
      <ArrowDown className="size-3 text-accent-text" />
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        crumbs={
          <>
            <span className="size-1.5 rounded-full" style={{ background: conn?.color || "var(--accent)" }} />
            <span>{conn?.name}</span>
            <span>/</span>
            <button
              type="button"
              onClick={() => setTenantOpen(true)}
              className="inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-hover hover:text-fg"
              title="切换或新建 Tenant"
            >
              <Building2 className="size-3" />
              <span className="font-mono">{conn?.tenant || "default_tenant"}</span>
            </button>
          </>
        }
        title={
          <Menu
            align="start"
            trigger={
              <button className="inline-flex items-center gap-1.5 rounded-md hover:text-accent-text">
                <Database className="size-4 text-subtle" />
                {db}
                <ChevronDown className="size-4 text-subtle" />
              </button>
            }
          >
            {dbs?.map((d) => (
              <MenuItem key={d.name} onSelect={() => navigate(`/c/${cid}/${encodeURIComponent(d.name)}`)}>
                <Database /> {d.name}
              </MenuItem>
            ))}
            {!readOnly ? <MenuSeparator /> : null}
            {!readOnly ? (
              <MenuItem onSelect={() => setNewDb(true)}>
                <Plus /> 新建数据库
              </MenuItem>
            ) : null}
            {!readOnly ? (
              <MenuItem
                danger
                onSelect={async () => {
                  if (
                    await confirm({
                      title: `删除数据库「${db}」？`,
                      body: "数据库内的所有集合和数据都会被永久删除，无法恢复。",
                      danger: true,
                      confirmText: "永久删除",
                      typeToConfirm: db,
                    })
                  )
                    dropDb.mutate();
                }}
              >
                <Trash2 /> 删除此数据库
              </MenuItem>
            ) : null}
          </Menu>
        }
        subtitle={cols ? `${cols.length} 个集合 · ${fmtNum(totalRecords)} 条记录` : " "}
        actions={
          <>
            <Button variant="ghost" size="icon" onClick={() => refetch()} aria-label="刷新">
              <RefreshCw className={isFetching ? "animate-spin" : ""} />
            </Button>
            {!readOnly ? (
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus /> 新建集合
              </Button>
            ) : null}
          </>
        }
      />

      <div className="min-h-0 flex-1 overflow-y-auto p-6">
        {cols && cols.length > 6 ? (
          <div className="relative mb-4 max-w-xs">
            <Search className="absolute top-2 left-2.5 size-4 text-subtle" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="筛选集合…" className="pl-8" />
          </div>
        ) : null}
        {isLoading ? <Spinner className="mx-auto mt-10" /> : null}
        <ErrorBox error={error} />
        {cols?.length === 0 ? (
          <Empty icon={<Layers />} title="还没有集合">
            {!readOnly ? (
              <Button variant="primary" className="mt-3" onClick={() => setCreating(true)}>
                <Plus /> 新建集合
              </Button>
            ) : null}
          </Empty>
        ) : null}

        {filtered.length ? (
          <div className="overflow-hidden rounded-xl border border-border bg-panel">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-border bg-sunken text-xs text-muted">
                <tr>
                  <th className="px-4 py-2 font-medium">
                    <button type="button" onClick={() => toggleSort("name")} className="inline-flex items-center gap-1 hover:text-fg">
                      名称 <SortIcon k="name" />
                    </button>
                  </th>
                  <th className="px-4 py-2 text-right font-medium">
                    <button type="button" onClick={() => toggleSort("count")} className="inline-flex items-center gap-1 hover:text-fg">
                      记录数 <SortIcon k="count" />
                    </button>
                  </th>
                  <th className="px-4 py-2 font-medium">
                    <button type="button" onClick={() => toggleSort("dimension")} className="inline-flex items-center gap-1 hover:text-fg">
                      维度 <SortIcon k="dimension" />
                    </button>
                  </th>
                  <th className="px-4 py-2 font-medium">度量</th>
                  <th className="px-4 py-2 font-medium">Embedding 函数</th>
                  <th className="w-12 px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => {
                  const ef = c.configuration.embedding_function;
                  const space = c.configuration.hnsw?.space ?? (c.configuration.spann?.space as string | undefined) ?? "l2";
                  return (
                    <tr key={c.id} className="group border-b border-border last:border-0 hover:bg-hover">
                      <td className="px-4 py-2.5">
                        <Link to={`/c/${cid}/${encodeURIComponent(db)}/${encodeURIComponent(c.name)}`} className="flex items-center gap-2 font-medium hover:text-accent-text">
                          <Layers className="size-3.5 text-subtle" />
                          {c.name}
                        </Link>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums">{fmtNum(c.count)}</td>
                      <td className="px-4 py-2.5 font-mono text-xs text-muted">{c.dimension ?? "—"}</td>
                      <td className="px-4 py-2.5">
                        <Badge>{space}</Badge>
                      </td>
                      <td className="px-4 py-2.5 text-xs text-muted">
                        {ef?.name ? (
                          <>
                            {ef.name}
                            {ef.config?.model_name ? <span className="text-subtle"> · {String(ef.config.model_name)}</span> : null}
                          </>
                        ) : (
                          <span className="text-subtle">{ef?.type ?? "—"}</span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right">
                        <Menu
                          trigger={
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              className="opacity-0 group-hover:opacity-100 data-[state=open]:opacity-100"
                              aria-label="集合操作"
                            >
                              <MoreHorizontal />
                            </Button>
                          }
                        >
                          <MenuItem onSelect={() => setCopyTarget(c.name)}>
                            <Copy /> 复制 / 迁移
                          </MenuItem>
                          <MenuItem onSelect={() => triggerDownload(api.exportUrl(cid, db, c.name, { format: "jsonl", embeddings: false }))}>
                            <Download /> 导出 JSONL
                          </MenuItem>
                          <MenuItem
                            onSelect={() => {
                              triggerDownload(api.collections.exportConfigUrl(cid, db, c.name, true));
                              toast.success(`已导出集合「${c.name}」配置`);
                            }}
                          >
                            <Download /> 导出配置 (JSON)
                          </MenuItem>
                          {!readOnly ? <MenuSeparator /> : null}
                          {!readOnly ? (
                            <MenuItem
                              danger
                              onSelect={async () => {
                                if (
                                  await confirm({
                                    title: `清空集合「${c.name}」中的所有记录？`,
                                    body: "将删除集合内的全部数据，但保留集合本身的配置与 Embedding 绑定。",
                                    danger: true,
                                    confirmText: "清空记录",
                                    typeToConfirm: c.name,
                                  })
                                )
                                  truncateCol.mutate(c.name);
                              }}
                            >
                              <Eraser /> 清空记录
                            </MenuItem>
                          ) : null}
                          {!readOnly ? (
                            <MenuItem
                              danger
                              onSelect={async () => {
                                if (
                                  await confirm({
                                    title: `删除集合「${c.name}」？`,
                                    body: "集合及其所有记录与向量将被永久删除，无法恢复。",
                                    danger: true,
                                    confirmText: "永久删除",
                                    typeToConfirm: c.name,
                                  })
                                )
                                  removeCol.mutate(c.name);
                              }}
                            >
                              <Trash2 /> 删除集合
                            </MenuItem>
                          ) : null}
                        </Menu>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>

      <CreateCollectionDialog cid={cid} db={db} open={creating} onOpenChange={setCreating} />
      <NewDatabaseDialog cid={cid} open={newDb} onOpenChange={setNewDb} />
      <TenantDialog cid={cid} currentTenant={conn?.tenant} readOnly={readOnly} open={tenantOpen} onOpenChange={setTenantOpen} />
      {copyTarget ? (
        <CopyCollectionDialog
          open={Boolean(copyTarget)}
          onOpenChange={(o) => !o && setCopyTarget(null)}
          source={{ connectionId: cid, database: db, collection: copyTarget }}
        />
      ) : null}
    </div>
  );
}

function TenantDialog({
  cid,
  currentTenant,
  readOnly,
  open,
  onOpenChange,
}: {
  cid: string;
  currentTenant?: string;
  readOnly: boolean;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const [name, setName] = useState(currentTenant ?? "");
  const [mode, setMode] = useState<"switch" | "create">("switch");
  const qc = useQueryClient();
  const navigate = useNavigate();

  const apply = useMutation({
    mutationFn: async () => {
      const target = name.trim();
      if (mode === "create") {
        await api.connections.createTenant(cid, target);
      }
      return api.connections.switchTenant(cid, target || undefined);
    },
    onSuccess: (updated) => {
      qc.invalidateQueries({ queryKey: keys.connections });
      qc.invalidateQueries({ queryKey: keys.databases(cid) });
      toast.success(`已切换到 tenant「${updated.tenant || "默认"}」`);
      onOpenChange(false);
      navigate(`/c/${cid}`);
    },
  });

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Tenant 管理"
      description="切换当前连接使用的 Tenant（留空恢复服务端默认），或在自建 Chroma 中新建 Tenant"
      width="max-w-sm"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button variant="primary" onClick={() => apply.mutate()} loading={apply.isPending} disabled={mode === "create" && name.trim().length < 3}>
            {mode === "create" ? "创建并切换" : "切换"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {!readOnly ? (
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-sunken p-1">
            <button
              type="button"
              onClick={() => setMode("switch")}
              className={`h-7 rounded-md text-xs font-medium ${mode === "switch" ? "bg-panel text-fg shadow-sm" : "text-muted"}`}
            >
              切换已有
            </button>
            <button
              type="button"
              onClick={() => setMode("create")}
              className={`h-7 rounded-md text-xs font-medium ${mode === "create" ? "bg-panel text-fg shadow-sm" : "text-muted"}`}
            >
              新建 Tenant
            </button>
          </div>
        ) : null}
        <Field label="Tenant 名称" hint={mode === "switch" ? "留空则从 /auth/identity 自动识别" : "至少 3 个字符，创建时会自动初始化 default_database"}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="default_tenant" autoFocus className="font-mono text-xs" />
        </Field>
        <ErrorBox error={apply.error} />
      </div>
    </Dialog>
  );
}

function NewDatabaseDialog({ cid, open, onOpenChange }: { cid: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [name, setName] = useState("");
  const qc = useQueryClient();
  const navigate = useNavigate();
  const create = useMutation({
    mutationFn: () => api.databases.create(cid, name.trim()),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.databases(cid) });
      onOpenChange(false);
      navigate(`/c/${cid}/${encodeURIComponent(name.trim())}`);
      setName("");
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="新建数据库"
      width="max-w-sm"
      footer={
        <Button variant="primary" onClick={() => create.mutate()} loading={create.isPending} disabled={!name.trim()}>
          创建
        </Button>
      }
    >
      <div className="space-y-3">
        <Field label="名称">
          <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus onKeyDown={(e) => e.key === "Enter" && name.trim() && create.mutate()} />
        </Field>
        <ErrorBox error={create.error} />
      </div>
    </Dialog>
  );
}
