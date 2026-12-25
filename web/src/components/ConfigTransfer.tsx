import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Copy, Download, FileUp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button, Dialog, type ButtonProps } from "@/components/ui";
import { api } from "@/lib/api";
import { keys } from "@/lib/queries";
import { copyText } from "@/lib/utils";

/** Trigger a server attachment download (works in both browser and Tauri desktop WebView). */
export function triggerDownload(url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = "";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function useImportConfig() {
  const qc = useQueryClient();
  const [importing, setImporting] = useState(false);

  const importFile = async (file: File) => {
    setImporting(true);
    try {
      const data = JSON.parse(await file.text());
      const res = await api.settings.importConfig(data);
      qc.invalidateQueries({ queryKey: keys.connections });
      qc.invalidateQueries({ queryKey: keys.profiles });
      qc.invalidateQueries({ queryKey: keys.settings });
      qc.invalidateQueries({ queryKey: ["collection"] });
      const parts: string[] = [];
      if (res.importedConnections) parts.push(`${res.importedConnections} 个连接`);
      if (res.importedProfiles) parts.push(`${res.importedProfiles} 个 Embedding 配置`);
      if (res.importedBindings) parts.push(`${res.importedBindings} 条集合绑定`);
      const added = parts.length ? `新增 ${parts.join("、")}` : "无新增配置";
      const skipped = res.skipped ? `（跳过 ${res.skipped} 个重复项）` : "";
      toast.success(`导入完成：${added}${skipped}`);
    } catch (e) {
      toast.error(`导入失败：${(e as Error).message}`);
    } finally {
      setImporting(false);
    }
  };

  return { importFile, importing };
}

export function ImportConfigButton({
  label = "导入配置",
  variant = "outline",
  size = "md",
  className,
}: {
  label?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const { importFile, importing } = useImportConfig();

  return (
    <>
      <Button type="button" variant={variant} size={size} loading={importing} className={className} onClick={() => inputRef.current?.click()}>
        <FileUp /> {label}
      </Button>
      <input
        ref={inputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void importFile(f);
          e.target.value = "";
        }}
      />
    </>
  );
}

export interface SingleExportTarget {
  kind: "connection" | "profile";
  id: string;
  name: string;
  hasSecret: boolean;
}

export function SingleConfigExportDialog({
  target,
  onOpenChange,
}: {
  target: SingleExportTarget | null;
  onOpenChange: (open: boolean) => void;
}) {
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [copying, setCopying] = useState(false);

  useEffect(() => {
    if (target) setIncludeSecrets(false);
  }, [target]);

  const queryOpts = target
    ? target.kind === "connection"
      ? { connectionId: target.id, includeSecrets }
      : { profileId: target.id, includeSecrets }
    : undefined;

  const isConn = target?.kind === "connection";
  const secretLabel = isConn ? "连接凭据（Token / 密码）" : "API Key";

  const doDownload = () => {
    if (!queryOpts) return;
    triggerDownload(api.settings.exportConfigUrl({ ...queryOpts, download: true }));
    toast.success(includeSecrets ? "已导出配置（包含明文密钥）" : "已导出脱敏配置");
    onOpenChange(false);
  };

  const doCopy = async () => {
    if (!queryOpts) return;
    setCopying(true);
    try {
      const cfg = await api.settings.exportConfig(queryOpts);
      await copyText(JSON.stringify(cfg, null, 2));
      toast.success(includeSecrets ? "已复制配置 JSON（包含明文密钥）" : "已复制脱敏配置 JSON");
      onOpenChange(false);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setCopying(false);
    }
  };

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={onOpenChange}
      title={isConn ? `导出连接「${target?.name ?? ""}」` : `导出 Embedding 配置「${target?.name ?? ""}」`}
      description={isConn ? "导出的 JSON 文件可直接通过「导入配置」还原，同时保留该连接下的集合 Embedding 绑定。" : "导出的 JSON 文件可直接通过「导入配置」还原到其他设备。"}
      width="max-w-md"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button variant="outline" onClick={doCopy} loading={copying}>
            <Copy /> 复制 JSON
          </Button>
          <Button variant="primary" onClick={doDownload}>
            <Download /> 导出 JSON
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {target?.hasSecret ? (
          <>
            <label className="flex cursor-pointer items-start gap-2 rounded-md border border-border px-3 py-2.5">
              <input
                type="checkbox"
                checked={includeSecrets}
                onChange={(e) => setIncludeSecrets(e.target.checked)}
                className="mt-0.5 accent-[var(--accent)]"
              />
              <span>
                <span className="block text-xs font-medium">包含 {secretLabel}</span>
                <span className="block text-[11px] leading-snug text-subtle">默认脱敏；勾选后会以明文写入导出文件，方便私密换机备份。</span>
              </span>
            </label>
            {includeSecrets ? (
              <div className="flex items-start gap-2 rounded-md bg-warn-soft px-3 py-2 text-xs text-warn">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span>导出文件将包含明文密钥，请妥善保管，切勿上传到公开仓库或分享给他人。</span>
              </div>
            ) : null}
          </>
        ) : (
          <p className="text-xs text-muted">此配置未保存密钥，导出文件可安全备份或分享。</p>
        )}
      </div>
    </Dialog>
  );
}
