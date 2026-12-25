import type { Metadata } from "@shared/types";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useInvalidateCollection } from "@/lib/queries";
import { parseJsonObject } from "@/lib/utils";
import type { Filters } from "./FilterBar";
import { JsonEditor } from "./JsonEditor";
import { Button, Dialog, ErrorBox, Field, Input } from "./ui";

export function BatchMetadataDialog({
  cid,
  db,
  col,
  open,
  onOpenChange,
  selectedIds,
  filters,
  knownKeys = [],
}: {
  cid: string;
  db: string;
  col: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  selectedIds: string[];
  filters: Filters;
  knownKeys?: string[];
}) {
  const [setJson, setSetJson] = useState("");
  const [unsetKeys, setUnsetKeys] = useState<Set<string>>(new Set());
  const [extraUnset, setExtraUnset] = useState("");
  const invalidate = useInvalidateCollection();

  useEffect(() => {
    if (open) {
      setSetJson("");
      setUnsetKeys(new Set());
      setExtraUnset("");
    }
  }, [open]);

  const byIds = selectedIds.length > 0;
  const toggleUnset = (k: string) =>
    setUnsetKeys((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  const apply = useMutation({
    mutationFn: () => {
      const set = parseJsonObject(setJson, "设置字段") as Metadata | null;
      const extra = extraUnset
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const unset = [...new Set([...unsetKeys, ...extra])];
      if ((!set || !Object.keys(set).length) && !unset.length) {
        throw new Error("请至少填写要新增/修改的字段，或选择要删除的字段");
      }
      return api.records.batchMetadata(cid, db, col, {
        ...(byIds
          ? { ids: selectedIds }
          : { ids: filters.ids ?? undefined, where: filters.where, whereDocument: filters.whereDocument }),
        ...(set && Object.keys(set).length ? { set } : {}),
        ...(unset.length ? { unset } : {}),
      });
    },
    onSuccess: (r) => {
      toast.success(`已更新 ${r.updated} 条记录的 Metadata`);
      invalidate(cid, db, col);
      onOpenChange(false);
    },
  });

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="批量修改 Metadata"
      description={
        byIds
          ? `作用于已选中的 ${selectedIds.length} 条记录（不会重新计算向量）`
          : "作用于当前过滤条件匹配的所有记录（不会重新计算向量）"
      }
      width="max-w-xl"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button variant="primary" onClick={() => apply.mutate()} loading={apply.isPending}>
            应用修改
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="新增或覆写字段（JSON 对象）" hint="仅更新这里列出的键，其余已有 metadata 会保留">
          <JsonEditor value={setJson} onChange={setSetJson} minHeight="90px" placeholder='{ "reviewed": true, "env": "prod" }' />
        </Field>

        <Field label="删除已有字段（可选）">
          {knownKeys.length ? (
            <div className="flex flex-wrap gap-1.5">
              {knownKeys.map((k) => (
                <label key={k} className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-border px-2 py-1 font-mono text-[11px] hover:bg-hover">
                  <input type="checkbox" checked={unsetKeys.has(k)} onChange={() => toggleUnset(k)} className="accent-[var(--accent)]" />
                  {k}
                </label>
              ))}
            </div>
          ) : null}
          <Input
            value={extraUnset}
            onChange={(e) => setExtraUnset(e.target.value)}
            placeholder="其它要删除的 key（逗号分隔）"
            className="font-mono text-xs"
          />
        </Field>

        <ErrorBox error={apply.error} />
      </div>
    </Dialog>
  );
}
