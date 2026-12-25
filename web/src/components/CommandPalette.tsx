import type { CollectionWithCount } from "@/lib/api";
import type { DatabaseInfo } from "@shared/types";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, Database, Home, Layers, Moon, Search, Server, Settings, Sun } from "lucide-react";
import { Dialog as D } from "radix-ui";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { keys, useConnections } from "@/lib/queries";
import { cn, fmtNum } from "@/lib/utils";
import { Kbd } from "./ui";

interface CmdItem {
  id: string;
  group: string;
  label: string;
  sub?: string;
  keywords?: string;
  icon: React.ReactNode;
  run: () => void;
}

export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [q, setQ] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const [tick, setTick] = useState(0);
  const { data: connections } = useConnections();
  const qc = useQueryClient();
  const navigate = useNavigate();

  // Global Cmd+K / Ctrl+K shortcut.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  // Reset search and opportunistically warm database/collection caches when opened.
  useEffect(() => {
    if (!open) return;
    setQ("");
    setActiveIdx(0);
    if (!connections?.length) return;
    let alive = true;
    (async () => {
      for (const conn of connections.slice(0, 6)) {
        try {
          const dbs = await qc.ensureQueryData({
            queryKey: keys.databases(conn.id),
            queryFn: () => api.databases.list(conn.id),
            staleTime: 30_000,
          });
          if (alive) setTick((t) => t + 1);
          for (const db of dbs.slice(0, 6)) {
            await qc
              .ensureQueryData({
                queryKey: keys.collections(conn.id, db.name),
                queryFn: async () => (await api.collections.list(conn.id, db.name)).sort((a, b) => a.name.localeCompare(b.name)),
                staleTime: 30_000,
              })
              .catch(() => {});
          }
          if (alive) setTick((t) => t + 1);
        } catch {
          /* offline connection */
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [open, connections, qc]);

  const items = useMemo<CmdItem[]>(() => {
    void tick;
    const out: CmdItem[] = [];
    const go = (to: string) => () => {
      onOpenChange(false);
      navigate(to);
    };

    for (const c of connections ?? []) {
      out.push({
        id: `conn:${c.id}`,
        group: "连接",
        label: c.name,
        sub: c.url,
        keywords: `${c.name} ${c.url} ${c.tenant ?? ""}`,
        icon: <Server className="size-3.5 text-subtle" />,
        run: go(`/c/${c.id}`),
      });
      const dbs = qc.getQueryData<DatabaseInfo[]>(keys.databases(c.id)) ?? [];
      for (const db of dbs) {
        out.push({
          id: `db:${c.id}/${db.name}`,
          group: "数据库",
          label: db.name,
          sub: c.name,
          keywords: `${c.name} ${db.name}`,
          icon: <Database className="size-3.5 text-subtle" />,
          run: go(`/c/${c.id}/${encodeURIComponent(db.name)}`),
        });
        const cols = qc.getQueryData<CollectionWithCount[]>(keys.collections(c.id, db.name)) ?? [];
        for (const col of cols) {
          out.push({
            id: `col:${c.id}/${db.name}/${col.name}`,
            group: "集合",
            label: col.name,
            sub: `${c.name} / ${db.name} · ${fmtNum(col.count)} 条`,
            keywords: `${c.name} ${db.name} ${col.name}`,
            icon: <Layers className="size-3.5 text-accent-text" />,
            run: go(`/c/${c.id}/${encodeURIComponent(db.name)}/${encodeURIComponent(col.name)}`),
          });
        }
      }
    }

    out.push(
      { id: "nav:home", group: "页面", label: "连接列表", icon: <Home className="size-3.5 text-subtle" />, run: go("/") },
      { id: "nav:migrations", group: "页面", label: "迁移 / 复制", icon: <ArrowRightLeft className="size-3.5 text-subtle" />, run: go("/migrations") },
      { id: "nav:settings", group: "页面", label: "设置与 Embedding", icon: <Settings className="size-3.5 text-subtle" />, run: go("/settings") },
      {
        id: "act:theme-light",
        group: "操作",
        label: "切换为浅色主题",
        keywords: "theme light",
        icon: <Sun className="size-3.5 text-subtle" />,
        run: () => {
          document.documentElement.dataset.theme = "light";
          try {
            localStorage.setItem("theme", "light");
          } catch {}
          onOpenChange(false);
        },
      },
      {
        id: "act:theme-dark",
        group: "操作",
        label: "切换为深色主题",
        keywords: "theme dark",
        icon: <Moon className="size-3.5 text-subtle" />,
        run: () => {
          document.documentElement.dataset.theme = "dark";
          try {
            localStorage.setItem("theme", "dark");
          } catch {}
          onOpenChange(false);
        },
      },
    );
    return out;
  }, [connections, qc, tick, navigate, onOpenChange]);

  const filtered = useMemo(() => {
    const tokens = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return items.slice(0, 30);
    return items
      .filter((it) => {
        const hay = `${it.group} ${it.label} ${it.sub ?? ""} ${it.keywords ?? ""}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      })
      .slice(0, 30);
  }, [items, q]);

  useEffect(() => {
    setActiveIdx(0);
  }, [q]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === "Enter" && filtered[activeIdx]) {
      e.preventDefault();
      filtered[activeIdx].run();
    }
  };

  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px]" />
        <D.Content
          onKeyDown={onKeyDown}
          className="fixed top-[12vh] left-1/2 z-50 flex max-h-[70vh] w-[min(580px,calc(100vw-32px))] -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-border bg-panel shadow-pop"
        >
          <D.Title className="sr-only">快速跳转命令面板</D.Title>
          <D.Description className="sr-only">搜索连接、数据库、集合或页面</D.Description>
          <div className="flex items-center gap-2 border-b border-border px-3.5 py-2.5">
            <Search className="size-4 shrink-0 text-subtle" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="搜索集合、数据库、连接或操作…"
              autoFocus
              className="min-w-0 flex-1 bg-transparent text-sm text-fg placeholder:text-subtle focus:outline-none"
            />
            <Kbd>ESC</Kbd>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {!filtered.length ? (
              <div className="py-10 text-center text-xs text-muted">没有匹配项</div>
            ) : (
              filtered.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={item.run}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px]",
                    idx === activeIdx ? "bg-accent-soft text-accent-text" : "text-fg hover:bg-hover",
                  )}
                >
                  {item.icon}
                  <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                  {item.sub ? <span className="max-w-56 truncate font-mono text-[11px] text-muted">{item.sub}</span> : null}
                  <span className="shrink-0 rounded bg-sunken px-1.5 py-0.5 text-[10px] text-subtle">{item.group}</span>
                </button>
              ))
            )}
          </div>
          <div className="flex items-center justify-between border-t border-border bg-sunken px-3.5 py-1.5 text-[11px] text-subtle">
            <span>↑↓ 选择 · Enter 跳转</span>
            <span>共 {items.length} 项</span>
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
