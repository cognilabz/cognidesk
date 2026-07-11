import { useCallback, useEffect, useRef, useState } from "react";

type PollingResourceOptions<T> = {
  enabled?: boolean;
  intervalMs: number;
  load: (signal: AbortSignal) => Promise<T>;
};

export function usePollingResource<T>(options: PollingResourceOptions<T>) {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const loadRef = useRef(options.load);
  const requestVersionRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  loadRef.current = options.load;

  const refresh = useCallback(async () => {
    const version = ++requestVersionRef.current;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setLoading(true);
    try {
      const next = await loadRef.current(controller.signal);
      if (!controller.signal.aborted && version === requestVersionRef.current) {
        setData(next);
        setError(null);
      }
    } catch (cause) {
      if (!controller.signal.aborted && version === requestVersionRef.current) {
        setError(cause instanceof Error ? cause.message : "Request failed");
      }
    } finally {
      if (version === requestVersionRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (options.enabled === false) {
      controllerRef.current?.abort();
      return undefined;
    }
    let timer: number | undefined;
    let disposed = false;
    const schedule = () => {
      if (disposed) return;
      timer = window.setTimeout(async () => {
        if (document.visibilityState === "visible") await refresh();
        schedule();
      }, options.intervalMs);
    };
    void refresh().finally(schedule);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      disposed = true;
      if (timer !== undefined) window.clearTimeout(timer);
      controllerRef.current?.abort();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [options.enabled, options.intervalMs, refresh]);

  return { data, error, loading, refresh };
}
