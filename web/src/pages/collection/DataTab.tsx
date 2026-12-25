import type { CollectionDetail, RecordRow } from "@shared/types";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { BarChart3, ChevronLeft, ChevronRight, Code2, Columns3, Download, FileUp, Filter, Plus, Tags, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { AddRecordsDialog } from "@/components/AddRecordsDialog";
import { BatchMetadataDialog } from "@/components/BatchMetadataDialog";
import { CodeDialog } from "@/components/CodeDialog";
import { confirm } from "@/components/confirm";
import { emptyFilters, FilterBar, hasFilters, type Filters } from "@/components/FilterBar";
import { ImportDialog } from "@/components/ImportDialog";
import { SchemaDialog } from "@/components/SchemaDialog";
import { Button, Empty, ErrorBox, Menu, MenuItem, MenuSeparator, Select, Spinner } from "@/components/ui";
import { api } from "@/lib/api";
import { keys, useCollectionSchema, useInvalidateCollection, useReadOnly } from "@/lib/queries";
import { cn, fmtNum, fmtScalar, metadataKeys } from "@/lib/utils";
import type { CollectionCtx } from "../CollectionPage";

const PAGE_SIZES = [25, 50, 100, 200];
const MAX_META_COLS = 4;

function loadCustomCols(storageKey: string): string[] | null {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) && arr.every((x) => typeof x === "string") ? arr : null;
  } catch {
    return null;
  }
}

export function DataTab({ ctx, detail }: { ctx: CollectionCtx; detail: CollectionDetail }) {
  const { cid, db, col, openRecord } = ctx;
  const colStorageKey = `cols:${cid}/${db}/${col}`;
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [customCols, setCustomCols] = useState<string[] | null>(() => loadCustomCols(colStorageKey));
  const [expandedDoc, setExpandedDoc] = useState(false);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [codeOpen, setCodeOpen] = useState(false);
  const [schemaOpen, setSchemaOpen] = useState(false);
  const [batchMetaOpen, setBatchMetaOpen] = useState(false);
  const invalidate = useInvalidateCollection();
  const readOnly = useReadOnly(cid);

  const schemaQuery = useCollectionSchema(cid, db, col, detail.count > 0);
  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: [...keys.records(cid, db, col), { page, pageSize, filters }],
    queryFn: ({ signal }) =>
      api.records.get(
        cid,
        db,
        col,
        {
          offset: page * pageSize,
          limit: pageSize,
          ids: filters.ids ?? undefined,
          where: filters.where,
          whereDocument: filters.whereDocument,
        },
        signal,
      ),
    placeholderData: keepPreviousData,
  });
  const rows = data?.rows ?? [];
  const total = data?.total ?? null;

  const pageMetaKeys = useMemo(() => metadataKeys(rows, 30), [rows]);
  const allMetaKeys = useMemo(() => {
    const seen = new Set<string>();
    for (const f of schemaQuery.data?.fields ?? []) seen.add(f.key);
    for (const k of pageMetaKeys) seen.add(k);
    return [...seen];
  }, [schemaQuery.data, pageMetaKeys]);

  const fieldValues = useMemo(() => {
    const out: Record<string, Array<string | number | boolean>> = {};
    for (const f of schemaQuery.data?.fields ?? []) {
      if (f.topValues?.length) out[f.key] = f.topValues.map((tv) => tv.value);
    }
    return out;
  }, [schemaQuery.data]);

  const metaCols = useMemo(
    () => (customCols !== null ? customCols : (schemaQuery.data?.fields.slice(0, MAX_META_COLS).map((f) => f.key) ?? pageMetaKeys.slice(0, MAX_META_COLS))),
    [customCols, schemaQuery.data, pageMetaKeys],
  );
  const hasExtraMeta = rows.some((r) => Object.keys(r.metadata ?? {}).some((k) => !metaCols.includes(k)));
  const lastPage = total !== null ? Math.max(0, Math.ceil(total / pageSize) - 1) : rows.length < pageSize ? page : Infinity;

  const saveCustomCols = (next: string[] | null) => {
    setCustomCols(next);
    try {
      if (next === null) localStorage.removeItem(colStorageKey);
      else localStorage.setItem(colStorageKey, JSON.stringify(next));
    } catch {
      /* ignore storage failure */
    }
  };

  const toggleCol = (key: string) => {
    const base = customCols ?? metaCols;
    const next = base.includes(key) ? base.filter((k) => k !== key) : [...base, key];
    saveCustomCols(next);
  };

  const applyFilters = (f: Filters) => {
    setFilters(f);
    setPage(0);
    setSelected(new Set());
  };

  const quickFilter = (key: string, val: string | number | boolean) => {
    applyFilters({ ids: null, where: { [key]: { $eq: val } }, whereDocument: null });
  };

  const removeSelected = useMutation({
    mutationFn: () => api.records.remove(cid, db, col, { ids: [...selected] }),
    onSuccess: (r) => {
      toast.success(`已删除 ${r.deleted ?? selected.size} 条记录`);
      setSelected(new Set());
      invalidate(cid, db, col);
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const removeMatching = useMutation({
    mutationFn: () =>
      api.records.remove(cid, db, col, {
        ids: filters.ids ?? undefined,
        where: filters.where,
        whereDocument: filters.whereDocument,
      }),
    onSuccess: (r) => {
      toast.success(`已删除 ${r.deleted ?? "所有"} 条匹配记录`);
      applyFilters(emptyFilters);
      invalidate(cid, db, col);
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const rowIds = useMemo(() => rows.map((r) => r.id), [rows]);
  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggleAll = () => setSelected(allOnPage ? new Set() : new Set(rowIds));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <>
      <div className="shrink-0 space-y-3 border-b border-border px-4 py-3">
        <FilterBar value={filters} onChange={applyFilters} metadataKeys={allMetaKeys} fieldValues={fieldValues} allowIds />
        <div className="flex flex-wrap items-center gap-2">
          {!readOnly ? (
            <Button variant="primary" size="sm" onClick={() => setAdding(true)}>
              <Plus /> 添加记录
            </Button>
          ) : null}
          {!readOnly ? (
            <Button variant="outline" size="sm" onClick={() => setImporting(true)}>
              <FileUp /> 导入
            </Button>
          ) : null}
          <Menu
            align="start"
            trigger={
              <Button variant="outline" size="sm">
                <Download /> 导出{hasFilters(filters) ? "匹配记录" : ""}
              </Button>
            }
          >
            {(
              [
                ["jsonl", false, "JSONL"],
                ["jsonl", true, "JSONL（含向量）"],
                null,
                ["csv", false, "CSV"],
                ["csv", true, "CSV（含向量）"],
              ] as const
            ).map((opt, i) =>
              opt ? (
                <MenuItem
                  key={i}
                  onSelect={() => {
                    const a = document.createElement("a");
                    a.href = api.exportUrl(cid, db, col, { format: opt[0], embeddings: opt[1], ...filters });
                    a.download = "";
                    a.click();
                  }}
                >
                  {opt[2]}
                </MenuItem>
              ) : (
                <MenuSeparator key={i} />
              ),
            )}
          </Menu>
          <Button variant="ghost" size="sm" onClick={() => setSchemaOpen(true)} disabled={!detail.count}>
            <BarChart3 /> 字段统计{schemaQuery.data?.fields.length ? ` (${schemaQuery.data.fields.length})` : ""}
          </Button>
          <Menu
            align="start"
            trigger={
              <Button variant="ghost" size="sm">
                <Columns3 /> 列
              </Button>
            }
          >
            <MenuItem onSelect={() => setExpandedDoc((v) => !v)}>
              {expandedDoc ? "✓ " : ""}Document 展开多行预览
            </MenuItem>
            {allMetaKeys.length ? <MenuSeparator /> : null}
            {allMetaKeys.slice(0, 24).map((k) => (
              <MenuItem key={k} onSelect={() => toggleCol(k)}>
                <span className="inline-block w-3 font-mono">{metaCols.includes(k) ? "✓" : ""}</span>
                <span className="truncate font-mono text-xs">{k}</span>
              </MenuItem>
            ))}
            {customCols !== null ? (
              <>
                <MenuSeparator />
                <MenuItem onSelect={() => saveCustomCols(null)}>恢复默认列</MenuItem>
              </>
            ) : null}
          </Menu>
          <Button variant="ghost" size="sm" onClick={() => setCodeOpen(true)}>
            <Code2 /> 代码
          </Button>
          {(selected.size > 0 || (hasFilters(filters) && rows.length > 0)) && !readOnly ? (
            <Button variant="outline" size="sm" onClick={() => setBatchMetaOpen(true)}>
              <Tags /> 批量改 Metadata{selected.size ? ` (${selected.size})` : ""}
            </Button>
          ) : null}
          {selected.size && !readOnly ? (
            <Button
              variant="outline"
              size="sm"
              className="text-danger"
              loading={removeSelected.isPending}
              onClick={async () => {
                if (await confirm({ title: `删除选中的 ${selected.size} 条记录？`, danger: true, confirmText: "删除" })) removeSelected.mutate();
              }}
            >
              <Trash2 /> 删除选中 ({selected.size})
            </Button>
          ) : null}
          {hasFilters(filters) && rows.length && !readOnly ? (
            <Button
              variant="ghost"
              size="sm"
              className="text-danger hover:text-danger"
              loading={removeMatching.isPending}
              onClick={async () => {
                if (
                  await confirm({
                    title: "删除所有匹配当前过滤条件的记录？",
                    body: (
                      <pre className="max-h-40 overflow-auto rounded bg-sunken p-2 font-mono text-[11px]">{JSON.stringify(filters, null, 2)}</pre>
                    ),
                    danger: true,
                    confirmText: "全部删除",
                  })
                )
                  removeMatching.mutate();
              }}
            >
              <Trash2 /> 删除全部匹配
            </Button>
          ) : null}
          <div className="flex-1" />
          {isFetching && !isLoading ? <Spinner className="size-3.5" /> : null}
          <span className="text-xs text-muted tabular-nums">
            {rows.length ? `${fmtNum(page * pageSize + 1)}–${fmtNum(page * pageSize + rows.length)}` : "0"}
            {total !== null ? ` / ${fmtNum(total)}` : hasFilters(filters) ? "（已过滤）" : ""}
          </span>
          <Select value={pageSize} onChange={(e) => (setPageSize(Number(e.target.value)), setPage(0))} className="h-7 w-20 text-xs">
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}/页
              </option>
            ))}
          </Select>
          <Button size="icon-sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="上一页">
            <ChevronLeft />
          </Button>
          <Button size="icon-sm" variant="outline" disabled={page >= lastPage} onClick={() => setPage(page + 1)} aria-label="下一页">
            <ChevronRight />
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {isLoading ? <Spinner className="mx-auto mt-10" /> : null}
        <ErrorBox error={error} className="m-4" />
        {data && !rows.length ? (
          <Empty title={hasFilters(filters) ? "没有匹配的记录" : detail.count ? "这一页没有数据" : "集合是空的"}>
            {!hasFilters(filters) && !detail.count && !readOnly ? (
              <Button variant="primary" className="mt-3" onClick={() => setAdding(true)}>
                <Plus /> 添加记录
              </Button>
            ) : null}
          </Empty>
        ) : null}
        {rows.length ? (
          <table className={cn("w-full border-separate border-spacing-0 text-left text-[12.5px]", isFetching && "opacity-70")}>
            <thead className="sticky top-0 z-10 bg-sunken text-[11.5px] text-muted">
              <tr>
                {!readOnly ? (
                  <th className="w-9 border-b border-border px-3 py-2">
                    <input type="checkbox" checked={allOnPage} onChange={toggleAll} aria-label="全选" className="accent-[var(--accent)]" />
                  </th>
                ) : null}
                <th className="border-b border-border px-3 py-2 font-medium">ID</th>
                <th className="border-b border-border px-3 py-2 font-medium">Document</th>
                {metaCols.map((k) => (
                  <th key={k} className="max-w-40 truncate border-b border-border px-3 py-2 font-mono font-medium" title={k}>
                    {k}
                  </th>
                ))}
                {hasExtraMeta ? <th className="border-b border-border px-3 py-2 font-medium">其它 metadata</th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <Row
                  key={r.id}
                  row={r}
                  metaCols={metaCols}
                  extraCol={hasExtraMeta}
                  expandedDoc={expandedDoc}
                  selectable={!readOnly}
                  selected={selected.has(r.id)}
                  onToggle={() => toggle(r.id)}
                  onQuickFilter={quickFilter}
                  onOpen={() => openRecord(r.id, rowIds)}
                />
              ))}
            </tbody>
          </table>
        ) : null}
      </div>

      <AddRecordsDialog cid={cid} db={db} col={col} open={adding} onOpenChange={setAdding} />
      <ImportDialog cid={cid} db={db} col={col} open={importing} onOpenChange={setImporting} />
      <SchemaDialog
        open={schemaOpen}
        onOpenChange={setSchemaOpen}
        schema={schemaQuery.data}
        isLoading={schemaQuery.isLoading}
        error={schemaQuery.error}
        onQuickFilter={quickFilter}
      />
      <BatchMetadataDialog
        cid={cid}
        db={db}
        col={col}
        open={batchMetaOpen}
        onOpenChange={setBatchMetaOpen}
        selectedIds={[...selected]}
        filters={filters}
        knownKeys={allMetaKeys}
      />
      <CodeDialog
        cid={cid}
        detail={detail}
        op={{ kind: "get", ids: filters.ids, where: filters.where, whereDocument: filters.whereDocument, limit: pageSize, offset: page * pageSize }}
        open={codeOpen}
        onOpenChange={setCodeOpen}
      />
    </>
  );
}

function isScalar(v: unknown): v is string | number | boolean {
  return typeof v === "string" || typeof v === "number" || typeof v === "boolean";
}

function Row({
  row,
  metaCols,
  extraCol,
  expandedDoc,
  selectable,
  selected,
  onToggle,
  onQuickFilter,
  onOpen,
}: {
  row: RecordRow;
  metaCols: string[];
  extraCol: boolean;
  expandedDoc: boolean;
  selectable: boolean;
  selected: boolean;
  onToggle: () => void;
  onQuickFilter: (k: string, v: string | number | boolean) => void;
  onOpen: () => void;
}) {
  const rest = Object.entries(row.metadata ?? {}).filter(([k]) => !metaCols.includes(k));
  const cell = "border-b border-border px-3 py-2 align-top";
  return (
    <tr onClick={onOpen} className={cn("cursor-pointer hover:bg-hover", selected && "bg-accent-soft hover:bg-accent-soft")}>
      {selectable ? (
        <td className={cell} onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" checked={selected} onChange={onToggle} aria-label={`选择 ${row.id}`} className="accent-[var(--accent)]" />
        </td>
      ) : null}
      <td className={cn(cell, "max-w-48 truncate font-mono text-[11.5px] text-muted")} title={row.id}>
        {row.id}
      </td>
      <td className={cn(cell, "max-w-xl min-w-64")}>
        {row.document ? (
          <span className={cn("leading-relaxed", expandedDoc ? "line-clamp-6 whitespace-pre-wrap" : "line-clamp-2")}>{row.document}</span>
        ) : (
          <span className="text-subtle">—</span>
        )}
      </td>
      {metaCols.map((k) => {
        const v = row.metadata?.[k];
        return (
          <td key={k} className={cn(cell, "group/cell max-w-44 font-mono text-[11.5px]")} title={v === undefined ? "" : fmtScalar(v)}>
            {v === undefined ? (
              <span className="text-subtle">—</span>
            ) : (
              <div className="flex items-center gap-1">
                <span className="min-w-0 flex-1 truncate">{fmtScalar(v)}</span>
                {isScalar(v) ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onQuickFilter(k, v);
                    }}
                    title={`按 ${k} = ${fmtScalar(v)} 筛选`}
                    className="shrink-0 rounded p-0.5 text-subtle opacity-0 hover:bg-sunken hover:text-accent-text group-hover/cell:opacity-100"
                  >
                    <Filter className="size-3" />
                  </button>
                ) : null}
              </div>
            )}
          </td>
        );
      })}
      {extraCol ? (
        <td className={cn(cell, "max-w-64")}>
          <div className="flex flex-wrap gap-1">
            {rest.slice(0, 3).map(([k, v]) =>
              isScalar(v) ? (
                <button
                  key={k}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onQuickFilter(k, v);
                  }}
                  title={`点击按 ${k} = ${fmtScalar(v)} 筛选`}
                  className="max-w-full truncate rounded bg-sunken px-1.5 py-0.5 font-mono text-[10.5px] text-muted hover:text-accent-text"
                >
                  {k}: {fmtScalar(v)}
                </button>
              ) : (
                <span key={k} className="max-w-full truncate rounded bg-sunken px-1.5 py-0.5 font-mono text-[10.5px] text-muted">
                  {k}: {fmtScalar(v)}
                </span>
              ),
            )}
            {rest.length > 3 ? <span className="text-[10.5px] text-subtle">+{rest.length - 3}</span> : null}
          </div>
        </td>
      ) : null}
    </tr>
  );
}
