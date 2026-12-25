import type { CollectionSchema } from "@shared/types";
import { BarChart3, Filter } from "lucide-react";
import { fmtNum, fmtScalar } from "@/lib/utils";
import { Badge, Dialog, Empty, ErrorBox, Spinner } from "./ui";

export function SchemaDialog({
  open,
  onOpenChange,
  schema,
  isLoading,
  error,
  onQuickFilter,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  schema?: CollectionSchema;
  isLoading: boolean;
  error?: unknown;
  onQuickFilter?: (key: string, value: string | number | boolean) => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Metadata 字段统计"
      description={
        schema
          ? `抽样 ${fmtNum(schema.sampled)} / ${fmtNum(schema.total)} 条记录 · 共发现 ${schema.fields.length} 个字段${onQuickFilter ? "（点击枚举值可直接筛选）" : ""}`
          : "抽样统计集合的 metadata 结构与取值分布"
      }
      width="max-w-3xl"
    >
      {isLoading ? <Spinner className="mx-auto my-8" /> : null}
      <ErrorBox error={error} />
      {schema && !schema.fields.length ? (
        <Empty icon={<BarChart3 />} title="未发现 Metadata 字段">
          抽样记录中没有任何 metadata 键值对。
        </Empty>
      ) : null}
      {schema && schema.fields.length ? (
        <div className="space-y-3">
          {schema.fields.map((f) => (
            <div key={f.key} className="rounded-lg border border-border bg-panel p-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <code className="font-mono text-[13px] font-semibold">{f.key}</code>
                {f.types.map((t) => (
                  <Badge key={t} tone="neutral">
                    {t}
                  </Badge>
                ))}
                {f.min !== undefined && f.max !== undefined ? (
                  <span className="font-mono text-[11px] text-muted">
                    范围 {f.min} – {f.max}
                  </span>
                ) : null}
                <span className="ml-auto font-mono text-[11px] text-muted tabular-nums">
                  {fmtNum(f.count)} ({Math.round(f.coverage * 100)}%)
                </span>
              </div>
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-sunken">
                <div className="h-full rounded-full bg-accent/80" style={{ width: `${Math.min(100, f.coverage * 100)}%` }} />
              </div>
              {f.topValues?.length ? (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {f.topValues.map((tv) => {
                    const label = fmtScalar(tv.value);
                    return onQuickFilter ? (
                      <button
                        key={`${typeof tv.value}:${label}`}
                        type="button"
                        onClick={() => {
                          onQuickFilter(f.key, tv.value);
                          onOpenChange(false);
                        }}
                        className="group inline-flex max-w-full items-center gap-1 rounded border border-border bg-sunken px-2 py-0.5 font-mono text-[11px] hover:border-accent hover:text-accent-text"
                        title={`按 ${f.key} = ${label} 筛选`}
                      >
                        <Filter className="size-2.5 text-subtle group-hover:text-accent-text" />
                        <span className="max-w-48 truncate">{label}</span>
                        <span className="text-[10px] text-subtle tabular-nums">{tv.count}</span>
                      </button>
                    ) : (
                      <span
                        key={`${typeof tv.value}:${label}`}
                        className="inline-flex max-w-full items-center gap-1 rounded border border-border bg-sunken px-2 py-0.5 font-mono text-[11px]"
                      >
                        <span className="max-w-48 truncate">{label}</span>
                        <span className="text-[10px] text-subtle tabular-nums">{tv.count}</span>
                      </span>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </Dialog>
  );
}
