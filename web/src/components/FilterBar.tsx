import { Braces, Hash, ListFilter, Plus, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { cn, parseJsonObject } from "@/lib/utils";
import { JsonEditor } from "./JsonEditor";
import { Button, ErrorBox, Input, Select } from "./ui";

export interface Filters {
  ids?: string[] | null;
  where: Record<string, unknown> | null;
  whereDocument: Record<string, unknown> | null;
}

export const emptyFilters: Filters = { ids: null, where: null, whereDocument: null };
export const hasFilters = (f: Filters) => Boolean(f.ids?.length || f.where || f.whereDocument);

const OPS = [
  ["$eq", "="],
  ["$ne", "≠"],
  ["$gt", ">"],
  ["$gte", "≥"],
  ["$lt", "<"],
  ["$lte", "≤"],
  ["$in", "in"],
  ["$nin", "not in"],
  ["$contains", "数组含"],
  ["$not_contains", "数组不含"],
] as const;
type Op = (typeof OPS)[number][0];
const OP_SET = new Set<string>(OPS.map(([op]) => op));

const DOC_OPS = [
  ["$contains", "包含"],
  ["$not_contains", "不包含"],
  ["$regex", "正则"],
  ["$not_regex", "不匹配正则"],
] as const;
type DocOp = (typeof DOC_OPS)[number][0];
const DOC_OP_SET = new Set<string>(DOC_OPS.map(([op]) => op));

interface Cond {
  key: string;
  op: Op;
  value: string;
}

/** "42" → 42, "true" → true, "\"42\"" → "42", otherwise the raw string. */
function parseValue(raw: string): string | number | boolean {
  const t = raw.trim();
  if (/^".*"$/.test(t)) return t.slice(1, -1);
  if (t === "true" || t === "false") return t === "true";
  if (t !== "" && !Number.isNaN(Number(t))) return Number(t);
  return t;
}

function formatBuilderValue(v: unknown): string {
  if (typeof v === "string") {
    if (v === "true" || v === "false" || (v !== "" && !Number.isNaN(Number(v)))) return JSON.stringify(v);
    return v;
  }
  return String(v);
}

function parseIds(raw: string): string[] | null {
  const parts = raw
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length ? [...new Set(parts)] : null;
}

function buildWhere(conds: Cond[], combinator: "$and" | "$or"): Record<string, unknown> | null {
  const parts = conds
    .filter((c) => c.key.trim() && c.value.trim())
    .map((c) => ({
      [c.key.trim()]: {
        [c.op]: c.op === "$in" || c.op === "$nin" ? c.value.split(",").map(parseValue) : parseValue(c.value),
      },
    }));
  if (!parts.length) return null;
  return parts.length === 1 ? parts[0] : { [combinator]: parts };
}

/** Attempt to parse a simple `where` object back into builder conditions (e.g. from quick-filter clicks). */
function tryParseWhere(where: Record<string, unknown> | null): { conds: Cond[]; combinator: "$and" | "$or" } | null {
  if (!where) return { conds: [], combinator: "$and" };
  const keys = Object.keys(where);
  if (!keys.length) return { conds: [], combinator: "$and" };
  let combinator: "$and" | "$or" = "$and";
  let items: unknown[] = [where];
  if (keys.length === 1 && (keys[0] === "$and" || keys[0] === "$or")) {
    const arr = where[keys[0]];
    if (!Array.isArray(arr)) return null;
    combinator = keys[0];
    items = arr;
  }
  const conds: Cond[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const ks = Object.keys(item);
    if (ks.length !== 1) return null;
    const k = ks[0];
    const v = (item as Record<string, unknown>)[k];
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      conds.push({ key: k, op: "$eq", value: formatBuilderValue(v) });
    } else if (v && typeof v === "object" && !Array.isArray(v)) {
      const ops = Object.keys(v);
      if (ops.length !== 1 || !OP_SET.has(ops[0])) return null;
      const op = ops[0] as Op;
      const val = (v as Record<string, unknown>)[op];
      if (op === "$in" || op === "$nin") {
        if (!Array.isArray(val)) return null;
        conds.push({ key: k, op, value: val.map(formatBuilderValue).join(", ") });
      } else if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
        conds.push({ key: k, op, value: formatBuilderValue(val) });
      } else {
        return null;
      }
    } else {
      return null;
    }
  }
  return { conds, combinator };
}

function tryParseDoc(whereDoc: Record<string, unknown> | null): { docOp: DocOp; doc: string } | null {
  if (!whereDoc) return { docOp: "$contains", doc: "" };
  const ks = Object.keys(whereDoc);
  if (!ks.length) return { docOp: "$contains", doc: "" };
  if (ks.length === 1 && DOC_OP_SET.has(ks[0]) && typeof whereDoc[ks[0]] === "string") {
    return { docOp: ks[0] as DocOp, doc: whereDoc[ks[0]] as string };
  }
  return null;
}

/**
 * IDs + Metadata conditions + document filter, with a raw JSON mode for nested logic.
 * Applies on submit only.
 */
export function FilterBar({
  value,
  onChange,
  metadataKeys = [],
  fieldValues = {},
  allowIds = false,
  className,
}: {
  value: Filters;
  onChange: (f: Filters) => void;
  metadataKeys?: string[];
  fieldValues?: Record<string, Array<string | number | boolean>>;
  allowIds?: boolean;
  className?: string;
}) {
  const [mode, setMode] = useState<"builder" | "json">("builder");
  const [idsText, setIdsText] = useState("");
  const [docOp, setDocOp] = useState<DocOp>("$contains");
  const [doc, setDoc] = useState("");
  const [combinator, setCombinator] = useState<"$and" | "$or">("$and");
  const [conds, setConds] = useState<Cond[]>([]);
  const [whereJson, setWhereJson] = useState("");
  const [docJson, setDocJson] = useState("");
  const [error, setError] = useState<string | null>(null);
  const listId = useId();
  const applied = useRef(value);

  useEffect(() => {
    if (!hasFilters(value)) {
      setIdsText("");
      setDocOp("$contains");
      setDoc("");
      setCombinator("$and");
      setConds([]);
      setWhereJson("");
      setDocJson("");
    } else if (value !== applied.current) {
      setIdsText(value.ids?.join(", ") ?? "");
      const parsedWhere = tryParseWhere(value.where);
      const parsedDoc = tryParseDoc(value.whereDocument);
      if (parsedWhere && parsedDoc) {
        setMode("builder");
        setConds(parsedWhere.conds);
        setCombinator(parsedWhere.combinator);
        setDocOp(parsedDoc.docOp);
        setDoc(parsedDoc.doc);
      } else {
        setMode("json");
        setWhereJson(value.where ? JSON.stringify(value.where, null, 2) : "");
        setDocJson(value.whereDocument ? JSON.stringify(value.whereDocument, null, 2) : "");
      }
    }
    applied.current = value;
  }, [value]);

  const apply = () => {
    try {
      setError(null);
      const ids = allowIds ? parseIds(idsText) : null;
      const next: Filters =
        mode === "builder"
          ? {
              ids,
              where: buildWhere(conds, combinator),
              whereDocument: doc.trim() ? { [docOp]: doc.trim() } : null,
            }
          : {
              ids,
              where: parseJsonObject(whereJson, "where"),
              whereDocument: parseJsonObject(docJson, "where_document"),
            };
      applied.current = next;
      onChange(next);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const switchMode = () => {
    if (mode === "builder") {
      const w = buildWhere(conds, combinator);
      setWhereJson(w ? JSON.stringify(w, null, 2) : "");
      setDocJson(doc.trim() ? JSON.stringify({ [docOp]: doc.trim() }, null, 2) : "");
    }
    setMode(mode === "builder" ? "json" : "builder");
  };

  const active = hasFilters(value);

  return (
    <div className={cn("space-y-2", className)}>
      {mode === "builder" ? (
        <div className="flex flex-wrap items-center gap-2">
          {allowIds ? (
            <div className="relative w-48 shrink-0">
              <Hash className="pointer-events-none absolute top-2 left-2.5 size-4 text-subtle" />
              <Input
                value={idsText}
                onChange={(e) => setIdsText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && apply()}
                placeholder="按 ID（逗号分隔）"
                className="pl-8 font-mono text-xs"
              />
            </div>
          ) : null}
          <div className="flex min-w-60 flex-1 items-center gap-1.5">
            <Select aria-label="文档操作符" value={docOp} onChange={(e) => setDocOp(e.target.value as DocOp)} className="w-28 shrink-0 text-xs">
              {DOC_OPS.map(([op, label]) => (
                <option key={op} value={op}>
                  文档{label}
                </option>
              ))}
            </Select>
            <div className="relative flex-1">
              <ListFilter className="pointer-events-none absolute top-2 left-2.5 size-4 text-subtle" />
              <Input
                value={doc}
                onChange={(e) => setDoc(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && apply()}
                placeholder={docOp.includes("regex") ? "正则表达式…" : "文档文本…"}
                className="pl-8"
              />
            </div>
          </div>
          <Button variant="outline" onClick={() => setConds([...conds, { key: metadataKeys[0] ?? "", op: "$eq", value: "" }])}>
            <Plus /> Metadata 条件
          </Button>
          <Button variant="ghost" onClick={switchMode} title="切换到 JSON 模式">
            <Braces /> JSON
          </Button>
          <Button variant="primary" onClick={apply}>
            应用
          </Button>
          {active ? (
            <Button variant="ghost" onClick={() => onChange(emptyFilters)}>
              清除
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="space-y-2">
          {allowIds ? (
            <div>
              <div className="mb-1 text-[11px] font-medium text-muted">ids（可选，逗号或空白分隔）</div>
              <Input
                value={idsText}
                onChange={(e) => setIdsText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && apply()}
                placeholder="id-1, id-2, …"
                className="font-mono text-xs"
              />
            </div>
          ) : null}
          <div className="grid gap-2 md:grid-cols-2">
            <div>
              <div className="mb-1 text-[11px] font-medium text-muted">where（metadata）</div>
              <JsonEditor value={whereJson} onChange={setWhereJson} minHeight="72px" maxHeight="200px" placeholder='{ "$and": [{ "source": "web" }, { "page": { "$gt": 3 } }] }' />
            </div>
            <div>
              <div className="mb-1 text-[11px] font-medium text-muted">where_document</div>
              <JsonEditor value={docJson} onChange={setDocJson} minHeight="72px" maxHeight="200px" placeholder='{ "$contains": "chroma" }' />
            </div>
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={switchMode}>
              <ListFilter /> 返回构建器
            </Button>
            <div className="flex-1" />
            {active ? (
              <Button variant="ghost" onClick={() => onChange(emptyFilters)}>
                清除
              </Button>
            ) : null}
            <Button variant="primary" onClick={apply}>
              应用
            </Button>
          </div>
        </div>
      )}

      {mode === "builder" && conds.length ? (
        <div className="space-y-1.5">
          <datalist id={listId}>
            {metadataKeys.map((k) => (
              <option key={k} value={k} />
            ))}
          </datalist>
          {conds.map((c, i) => {
            const update = (patch: Partial<Cond>) => setConds(conds.map((x, j) => (j === i ? { ...x, ...patch } : x)));
            const suggestions = fieldValues[c.key.trim()] ?? [];
            const valListId = `${listId}-v-${i}`;
            return (
              <div key={i} className="flex flex-wrap items-center gap-2">
                {i === 0 ? (
                  <span className="w-12 text-right text-[11px] text-subtle">where</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setCombinator(combinator === "$and" ? "$or" : "$and")}
                    title="点击切换 AND / OR"
                    className="h-6 w-12 rounded border border-border bg-sunken text-center font-mono text-[11px] text-muted hover:border-accent hover:text-accent-text"
                  >
                    {combinator === "$and" ? "and" : "or"}
                  </button>
                )}
                <Input list={listId} value={c.key} onChange={(e) => update({ key: e.target.value })} placeholder="key" className="w-40 font-mono text-xs" />
                <Select value={c.op} onChange={(e) => update({ op: e.target.value as Op })} className="w-28 text-xs">
                  {OPS.map(([op, label]) => (
                    <option key={op} value={op}>
                      {label}
                    </option>
                  ))}
                </Select>
                <Input
                  list={suggestions.length ? valListId : undefined}
                  value={c.value}
                  onChange={(e) => update({ value: e.target.value })}
                  onKeyDown={(e) => e.key === "Enter" && apply()}
                  placeholder={c.op === "$in" || c.op === "$nin" ? "a, b, 3" : '值（数字/true/"字符串"）'}
                  className="w-56 font-mono text-xs"
                />
                {suggestions.length ? (
                  <datalist id={valListId}>
                    {suggestions.map((v) => (
                      <option key={String(v)} value={formatBuilderValue(v)} />
                    ))}
                  </datalist>
                ) : null}
                <Button variant="ghost" size="icon-sm" onClick={() => setConds(conds.filter((_, j) => j !== i))} aria-label="移除条件">
                  <X />
                </Button>
              </div>
            );
          })}
        </div>
      ) : null}
      {error ? <ErrorBox error={error} /> : null}
    </div>
  );
}
