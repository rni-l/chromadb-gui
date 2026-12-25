import { AlertTriangle, Home, RefreshCw } from "lucide-react";
import { isRouteErrorResponse, useRouteError } from "react-router-dom";
import { Button } from "@/components/ui";
import { isChunkLoadError } from "@/lib/lazy";

function formatError(err: unknown): string {
  if (isRouteErrorResponse(err)) return `${err.status} ${err.statusText}`;
  if (err instanceof Error) return err.message;
  return String(err ?? "未知错误");
}

export function RouteErrorBoundary({ fullPage = false }: { fullPage?: boolean }) {
  const err = useRouteError();
  const chunkError = isChunkLoadError(err);
  const message = formatError(err);

  return (
    <div className={`flex flex-1 flex-col items-center justify-center p-6 text-center ${fullPage ? "h-full" : "min-h-0"}`}>
      <div className="w-full max-w-md rounded-xl border border-border bg-panel p-6 shadow-pop">
        <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-danger-soft text-danger">
          <AlertTriangle className="size-5" />
        </div>
        <h2 className="mt-3 text-base font-semibold">{chunkError ? "页面资源已更新" : "页面出现异常"}</h2>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          {chunkError
            ? "检测到前端资源版本不一致（通常是应用更新或服务重启导致），请重新加载页面。"
            : "渲染当前视图时发生错误，可以尝试重新加载或返回首页。"}
        </p>
        <pre className="mt-3 max-h-32 overflow-auto rounded-md bg-sunken px-3 py-2 text-left font-mono text-[11px] break-all whitespace-pre-wrap text-muted">
          {message}
        </pre>
        <div className="mt-4 flex items-center justify-center gap-2">
          <Button variant="primary" onClick={() => window.location.reload()}>
            <RefreshCw /> 重新加载
          </Button>
          <Button variant="outline" onClick={() => (window.location.href = "/")}>
            <Home /> 返回首页
          </Button>
        </div>
      </div>
    </div>
  );
}
