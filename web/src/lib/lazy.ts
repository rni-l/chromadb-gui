import { lazy, type ComponentType } from "react";

const RELOAD_KEY = "chroma-gui:chunk-reload";

export function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /dynamically imported module|Importing a module script failed|valid JavaScript MIME type|error loading dynamically imported module/i.test(msg);
}

/** Reload the page at most once per 15s window to pick up fresh HTML/chunk hashes after an upgrade. */
export function tryReloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < 15_000) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithReload<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>) {
  return lazy(() =>
    factory().catch((err) => {
      if (isChunkLoadError(err) && tryReloadOnce()) {
        // Keep Suspense pending while the browser reloads to avoid flashing an error UI.
        return new Promise<never>(() => {});
      }
      throw err;
    }),
  );
}
