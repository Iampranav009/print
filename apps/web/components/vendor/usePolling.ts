import { useEffect } from "react";

/**
 * Runs `load` now and every `intervalMs`, but only while the tab is visible.
 * The in-flight request is aborted on unmount, on hide and before each new run.
 */
export function usePolling(load: (signal: AbortSignal) => Promise<void>, intervalMs: number) {
  useEffect(() => {
    let ctrl: AbortController | null = null;
    let timer: number | undefined;
    const run = () => {
      ctrl?.abort();
      ctrl = new AbortController();
      void load(ctrl.signal);
    };
    const stop = () => {
      window.clearInterval(timer);
      timer = undefined;
      ctrl?.abort();
    };
    const start = () => {
      stop();
      run();
      timer = window.setInterval(run, intervalMs);
    };
    const onVisibility = () => (document.hidden ? stop() : start());
    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stop();
    };
  }, [load, intervalMs]);
}
