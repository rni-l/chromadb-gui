import type { EmbeddingProfileInput, EmbeddingProfilePublic, EmbeddingProviderType, OllamaModelInfo } from "@shared/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ChevronRight, Copy, Cpu, Download, HardDrive, Pencil, Plus, RefreshCw, Trash2, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ImportConfigButton, SingleConfigExportDialog, triggerDownload, type SingleExportTarget } from "@/components/ConfigTransfer";
import { confirm } from "@/components/confirm";
import { JsonEditor } from "@/components/JsonEditor";
import { Badge, Button, Dialog, ErrorBox, Field, Input, Select } from "@/components/ui";
import { PageHeader } from "@/layout/AppShell";
import { api } from "@/lib/api";
import { keys, useConnections, useProfiles, useSettings } from "@/lib/queries";
import { cn, copyText, parseJsonObject } from "@/lib/utils";

interface Preset {
  label: string;
  type: EmbeddingProviderType;
  baseUrl: string;
  model: string;
  apiVersion?: string;
}

const PRESETS: Preset[] = [
  { label: "OpenAI", type: "openai", baseUrl: "https://api.openai.com/v1", model: "text-embedding-3-small" },
  { label: "Ollama", type: "ollama", baseUrl: "http://localhost:11434", model: "nomic-embed-text" },
  { label: "Gemini", type: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-embedding-001" },
  { label: "Cohere", type: "cohere", baseUrl: "https://api.cohere.com/v2", model: "embed-multilingual-v3.0" },
  { label: "Azure OpenAI", type: "azure-openai", baseUrl: "https://<resource>.openai.azure.com", model: "text-embedding-3-small", apiVersion: "2024-02-01" },
  { label: "Jina", type: "openai", baseUrl: "https://api.jina.ai/v1", model: "jina-embeddings-v3" },
  { label: "Mistral", type: "openai", baseUrl: "https://api.mistral.ai/v1", model: "mistral-embed" },
  { label: "Voyage AI", type: "openai", baseUrl: "https://api.voyageai.com/v1", model: "voyage-3.5" },
  { label: "硅基流动", type: "openai", baseUrl: "https://api.siliconflow.cn/v1", model: "BAAI/bge-m3" },
  { label: "阿里云百炼", type: "openai", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "text-embedding-v4" },
  { label: "智谱", type: "openai", baseUrl: "https://open.bigmodel.cn/api/paas/v4", model: "embedding-3" },
];

const typeLabel: Record<EmbeddingProviderType, string> = {
  default: "本地 ONNX",
  openai: "OpenAI 兼容",
  ollama: "Ollama",
  gemini: "Gemini",
  cohere: "Cohere",
  "azure-openai": "Azure OpenAI",
};

function fmtBytes(bytes: number) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function SettingsPage() {
  const { data: profiles } = useProfiles();
  const [editing, setEditing] = useState<{ open: boolean; profile?: EmbeddingProfilePublic }>({ open: false });
  const [exportTarget, setExportTarget] = useState<SingleExportTarget | null>(null);
  const qc = useQueryClient();

  const remove = useMutation({
    mutationFn: (id: string) => api.profiles.remove(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.profiles }),
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="设置" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-8 p-6">
          <section>
            <div className="mb-3 flex items-end justify-between gap-4">
              <div>
                <h2 className="text-[15px] font-semibold">Embedding 配置</h2>
                <p className="mt-0.5 text-xs text-muted">用于写入文档和语义检索。打开集合时会按集合声明的 embedding function 自动匹配（模型名 + 地址）。</p>
              </div>
              <div className="flex items-center gap-2">
                <ImportConfigButton label="导入" variant="outline" />
                <Button variant="primary" onClick={() => setEditing({ open: true })}>
                  <Plus /> 添加
                </Button>
              </div>
            </div>
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-panel">
              {profiles?.map((p) => (
                <div key={p.id} className="flex items-center gap-3 px-4 py-3">
                  <Cpu className="size-4 shrink-0 text-subtle" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13px] font-medium">{p.name}</span>
                      <Badge>{typeLabel[p.type]}</Badge>
                      {p.builtin ? <Badge tone="accent">内置</Badge> : null}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-muted">
                      {p.model}
                      {p.baseUrl ? ` · ${p.baseUrl}` : ""}
                      {p.type !== "default" && p.type !== "ollama" ? (p.hasApiKey ? " · 🔑 已保存" : " · 无 API Key") : ""}
                    </div>
                  </div>
                  {!p.builtin ? (
                    <>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => setExportTarget({ kind: "profile", id: p.id, name: p.name, hasSecret: p.hasApiKey })}
                        aria-label="导出配置"
                        title="导出此 Embedding 配置"
                      >
                        <Download />
                      </Button>
                      <Button variant="ghost" size="icon-sm" onClick={() => setEditing({ open: true, profile: p })} aria-label="编辑">
                        <Pencil />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={async () => {
                          if (await confirm({ title: `删除「${p.name}」？`, body: "绑定了此配置的集合会恢复为自动匹配。", danger: true, confirmText: "删除" }))
                            remove.mutate(p.id);
                        }}
                        aria-label="删除"
                      >
                        <Trash2 />
                      </Button>
                    </>
                  ) : null}
                </div>
              ))}
            </div>
          </section>

          <LocalModelSection />
          <ConfigBackupSection />
        </div>
      </div>
      <ProfileDialog open={editing.open} profile={editing.profile} onOpenChange={(open) => setEditing((e) => ({ ...e, open }))} />
      <SingleConfigExportDialog target={exportTarget} onOpenChange={(open) => !open && setExportTarget(null)} />
    </div>
  );
}

function LocalModelSection() {
  const { data: settings } = useSettings();
  const [value, setValue] = useState("");
  const qc = useQueryClient();
  useEffect(() => setValue(settings?.hfEndpoint ?? ""), [settings]);

  const modelStatus = useQuery({
    queryKey: ["local-model-status"],
    queryFn: api.settings.localModel,
  });

  const save = useMutation({
    mutationFn: (hfEndpoint: string) => api.settings.save({ hfEndpoint }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.settings });
      toast.success("已保存下载源");
    },
  });

  const warmup = useMutation({
    mutationFn: api.settings.downloadLocalModel,
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["local-model-status"] });
      toast.success(`本地模型已就绪（${r.dimension} 维 · ${r.latencyMs}ms）`);
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const clear = useMutation({
    mutationFn: api.settings.clearLocalModel,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["local-model-status"] });
      toast.success("已清理本地模型缓存");
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-[15px] font-semibold">内置本地模型 (all-MiniLM-L6-v2)</h2>
        <p className="mt-0.5 text-xs text-muted">
          约 90MB，首次使用时从 HuggingFace 下载并缓存在本机。国内网络建议配置镜像。
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-panel px-4 py-3">
        <div className="flex items-center gap-2.5 text-xs">
          <HardDrive className="size-4 text-subtle" />
          <div>
            <div className="flex items-center gap-2">
              <span className="font-medium">缓存状态</span>
              {modelStatus.data?.cached ? (
                <Badge tone="success">已缓存 · {fmtBytes(modelStatus.data.sizeBytes)}</Badge>
              ) : (
                <Badge tone="neutral">未下载</Badge>
              )}
            </div>
            {modelStatus.data?.path ? <div className="mt-0.5 font-mono text-[11px] text-subtle">{modelStatus.data.path}</div> : null}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => warmup.mutate()} loading={warmup.isPending}>
            <Download /> {modelStatus.data?.cached ? "校验模型" : "立即预下载"}
          </Button>
          {modelStatus.data?.cached ? (
            <Button
              variant="ghost"
              size="sm"
              className="text-danger hover:text-danger"
              loading={clear.isPending}
              onClick={async () => {
                if (await confirm({ title: "清理本地模型缓存？", body: "下次使用内置模型时需要重新下载。", danger: true, confirmText: "清理" }))
                  clear.mutate();
              }}
            >
              <Trash2 /> 清理缓存
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex gap-2">
        <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://huggingface.co（默认）" className="font-mono text-xs" />
        <Button variant="outline" onClick={() => setValue("https://hf-mirror.com")}>
          使用 hf-mirror
        </Button>
        <Button variant="primary" onClick={() => save.mutate(value.trim())} loading={save.isPending} disabled={value === (settings?.hfEndpoint ?? "")}>
          保存
        </Button>
      </div>
    </section>
  );
}

function ConfigBackupSection() {
  const { data: connections } = useConnections();
  const { data: profiles } = useProfiles();
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [copying, setCopying] = useState(false);

  const customProfileCount = (profiles ?? []).filter((p) => !p.builtin).length;
  const connCount = connections?.length ?? 0;

  const doExport = () => {
    triggerDownload(api.settings.exportConfigUrl({ includeSecrets, download: true }));
    toast.success(includeSecrets ? "已导出完整配置（包含明文凭据与 API Key）" : "已导出脱敏配置（不含密码与 API Key）");
  };

  const doCopy = async () => {
    setCopying(true);
    try {
      const cfg = await api.settings.exportConfig({ includeSecrets });
      await copyText(JSON.stringify(cfg, null, 2));
      toast.success(includeSecrets ? "已复制完整配置 JSON（包含明文凭据与 API Key）" : "已复制脱敏配置 JSON");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setCopying(false);
    }
  };

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-[15px] font-semibold">配置备份与迁移</h2>
        <p className="mt-0.5 text-xs text-muted">
          导出全部连接（{connCount}）、Embedding 配置（{customProfileCount}）、集合绑定关系与全局设置，用于换机迁移或团队共享。导入时会自动跳过重复项并还原集合绑定。
        </p>
      </div>

      <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-border bg-panel px-4 py-3">
        <input
          type="checkbox"
          checked={includeSecrets}
          onChange={(e) => setIncludeSecrets(e.target.checked)}
          className="mt-0.5 accent-[var(--accent)]"
        />
        <span>
          <span className="block text-xs font-medium">导出时包含连接凭据（Token / 密码）与 Embedding API Key</span>
          <span className="block text-[11px] leading-snug text-subtle">默认关闭（脱敏导出）。仅在个人可信环境下换机备份时开启。</span>
        </span>
      </label>

      {includeSecrets ? (
        <div className="flex items-start gap-2 rounded-md bg-warn-soft px-3 py-2 text-xs text-warn">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>当前已开启明文密钥导出：导出的 JSON 将包含连接凭据与 API Key，请妥善保管，切勿上传至公开仓库或发送给他人。</span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={doExport}>
          <Download /> 导出配置 (JSON)
        </Button>
        <Button variant="outline" onClick={doCopy} loading={copying}>
          <Copy /> 复制 JSON
        </Button>
        <ImportConfigButton label="导入配置 (JSON)" variant="outline" />
      </div>
    </section>
  );
}

const blank = (): EmbeddingProfileInput => ({ name: "", type: "openai", model: "", baseUrl: "", apiKey: "", apiVersion: "" });

function ProfileDialog({ open, onOpenChange, profile }: { open: boolean; onOpenChange: (o: boolean) => void; profile?: EmbeddingProfilePublic }) {
  const [form, setForm] = useState<EmbeddingProfileInput>(blank);
  const [headersJson, setHeadersJson] = useState("");
  const [showHeaders, setShowHeaders] = useState(false);
  const [ollamaModels, setOllamaModels] = useState<OllamaModelInfo[]>([]);
  const [result, setResult] = useState<Awaited<ReturnType<typeof api.profiles.test>> | null>(null);
  const qc = useQueryClient();

  useEffect(() => {
    if (!open) return;
    setResult(null);
    setOllamaModels([]);
    setForm(profile ? { ...profile, apiKey: "" } : blank());
    const hasHeaders = Boolean(profile?.headers && Object.keys(profile.headers).length);
    setHeadersJson(hasHeaders ? JSON.stringify(profile!.headers, null, 2) : "");
    setShowHeaders(hasHeaders);
  }, [open, profile]);

  const set = <K extends keyof EmbeddingProfileInput>(k: K, v: EmbeddingProfileInput[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setResult(null);
  };
  const applyPreset = (p: Preset) => {
    setForm((f) => ({
      ...f,
      type: p.type,
      baseUrl: p.baseUrl,
      model: p.model,
      apiVersion: p.apiVersion ?? "",
      name: f.name || `${p.label} ${p.model}`,
    }));
    setResult(null);
  };
  const payload = (): EmbeddingProfileInput => {
    const parsedHeaders = parseJsonObject(headersJson, "自定义 Headers");
    let headers: Record<string, string> | undefined;
    if (parsedHeaders && Object.keys(parsedHeaders).length) {
      headers = Object.fromEntries(Object.entries(parsedHeaders).map(([k, v]) => [k, String(v)]));
    }
    return {
      ...form,
      name: form.name.trim() || `${form.model}`,
      dimensions: form.dimensions || undefined,
      apiVersion: form.apiVersion?.trim() || undefined,
      headers,
    };
  };

  const fetchOllama = useMutation({
    mutationFn: () => api.profiles.ollamaModels(form.baseUrl),
    onSuccess: (r) => {
      setOllamaModels(r.models);
      if (!r.models.length) toast.info("Ollama 未发现已拉取的模型");
      else if (!form.model) set("model", r.models[0].name);
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const test = useMutation({ mutationFn: () => api.profiles.test(payload()), onSuccess: setResult });
  const save = useMutation({
    mutationFn: () => (profile ? api.profiles.update(profile.id, payload()) : api.profiles.create(payload())),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.profiles });
      qc.invalidateQueries({ queryKey: ["collection"] });
      onOpenChange(false);
      toast.success("已保存");
    },
  });

  const needsKey = form.type !== "ollama" && form.type !== "default";
  const supportsDims = form.type === "openai" || form.type === "gemini" || form.type === "cohere" || form.type === "azure-openai";

  const baseLabel: Record<EmbeddingProviderType, string> = {
    default: "Base URL",
    openai: "Base URL",
    ollama: "Ollama 地址",
    gemini: "Gemini API Base URL（可选）",
    cohere: "Cohere API Base URL（可选）",
    "azure-openai": "Azure OpenAI Endpoint",
  };
  const basePlaceholder: Record<EmbeddingProviderType, string> = {
    default: "",
    openai: "https://api.openai.com/v1",
    ollama: "http://localhost:11434",
    gemini: "https://generativelanguage.googleapis.com/v1beta",
    cohere: "https://api.cohere.com/v2",
    "azure-openai": "https://<resource>.openai.azure.com",
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={profile ? "编辑 Embedding 配置" : "添加 Embedding 配置"}
      description="API Key 仅保存在本机配置文件中"
      footer={
        <>
          <Button variant="outline" className="mr-auto" onClick={() => test.mutate()} loading={test.isPending} disabled={!form.model}>
            <Zap /> 测试
          </Button>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button variant="primary" onClick={() => save.mutate()} loading={save.isPending} disabled={!form.model}>
            保存
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!profile ? (
          <div>
            <div className="mb-1.5 text-xs font-medium text-muted">快速选择</div>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className={cn(
                    "h-7 rounded-md border border-border px-2.5 text-xs hover:border-accent hover:text-accent-text",
                    form.baseUrl === p.baseUrl && form.type === p.type && "border-accent bg-accent-soft text-accent-text",
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label="类型">
            <Select value={form.type} onChange={(e) => set("type", e.target.value as EmbeddingProviderType)}>
              <option value="openai">OpenAI / 兼容接口</option>
              <option value="ollama">Ollama</option>
              <option value="gemini">Google Gemini</option>
              <option value="cohere">Cohere</option>
              <option value="azure-openai">Azure OpenAI</option>
            </Select>
          </Field>
          <Field label="名称">
            <Input value={form.name} onChange={(e) => set("name", e.target.value)} placeholder={form.model || "我的 embedding"} />
          </Field>
        </div>
        <Field label={baseLabel[form.type]} hint={form.type === "openai" ? "以 /v1 结尾的 OpenAI 兼容地址，请求 {base}/embeddings" : undefined}>
          <Input value={form.baseUrl ?? ""} onChange={(e) => set("baseUrl", e.target.value)} className="font-mono text-xs" placeholder={basePlaceholder[form.type]} />
        </Field>
        <div className={cn("grid gap-3", supportsDims ? "grid-cols-[1fr_120px]" : "grid-cols-1")}>
          <Field label={form.type === "azure-openai" ? "Deployment 名称" : "模型"} hint="需与集合写入时用的模型一致，自动匹配也靠它">
            <div className="flex gap-2">
              <Input value={form.model ?? ""} onChange={(e) => set("model", e.target.value)} className="font-mono text-xs" />
              {form.type === "ollama" ? (
                <Button type="button" variant="outline" onClick={() => fetchOllama.mutate()} loading={fetchOllama.isPending}>
                  <RefreshCw /> 拉取模型
                </Button>
              ) : null}
            </div>
            {form.type === "ollama" && ollamaModels.length ? (
              <Select value={form.model ?? ""} onChange={(e) => set("model", e.target.value)} className="mt-1.5 font-mono text-xs">
                {ollamaModels.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name}
                    {m.size ? ` (${fmtBytes(m.size)})` : ""}
                  </option>
                ))}
              </Select>
            ) : null}
          </Field>
          {supportsDims ? (
            <Field label="维度（可选）" hint="仅支持的模型">
              <Input type="number" value={form.dimensions ?? ""} onChange={(e) => set("dimensions", e.target.value ? Number(e.target.value) : undefined)} />
            </Field>
          ) : null}
        </div>
        {form.type === "azure-openai" ? (
          <Field label="API Version" hint="例如 2024-02-01">
            <Input value={form.apiVersion ?? ""} onChange={(e) => set("apiVersion", e.target.value)} placeholder="2024-02-01" className="font-mono text-xs" />
          </Field>
        ) : null}
        {needsKey ? (
          <Field label="API Key">
            <Input
              type="password"
              value={form.apiKey ?? ""}
              onChange={(e) => set("apiKey", e.target.value)}
              placeholder={profile?.hasApiKey ? "••••••（留空保持不变）" : "sk-…"}
              autoComplete="off"
            />
          </Field>
        ) : null}

        <button type="button" onClick={() => setShowHeaders(!showHeaders)} className="flex items-center gap-1 text-xs font-medium text-muted hover:text-fg">
          <ChevronRight className={cn("size-3.5 transition-transform", showHeaders && "rotate-90")} />
          自定义 HTTP Headers（可选）
        </button>
        {showHeaders ? (
          <Field label="请求头（JSON 对象）" hint="适用于需要额外鉴权头的企业代理/网关">
            <JsonEditor value={headersJson} onChange={setHeadersJson} minHeight="64px" placeholder='{ "X-Org-Id": "team-a" }' />
          </Field>
        ) : null}

        {result?.ok ? (
          <div className="flex items-start gap-2 rounded-md bg-success-soft px-3 py-2 text-xs text-success">
            <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
            <div>
              可用 · {result.dimension} 维 · {result.latencyMs}ms
              <div className="mt-0.5 font-mono opacity-80">[{result.sample?.map((v) => v.toFixed(3)).join(", ")}, …]</div>
            </div>
          </div>
        ) : null}
        {result && !result.ok ? <ErrorBox error={result.error} /> : null}
        <ErrorBox error={test.error ?? save.error} />
      </div>
    </Dialog>
  );
}
