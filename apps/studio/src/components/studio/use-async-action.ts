import { useCallback, useRef, useState } from "react";

export function useAsyncAction() {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const versionRef = useRef(0);

  const run = useCallback(async <T,>(name: string, action: () => Promise<T>): Promise<T | undefined> => {
    const version = ++versionRef.current;
    setBusyAction(name);
    setActionError(null);
    try {
      return await action();
    } catch (error) {
      if (version === versionRef.current) {
        setActionError(error instanceof Error ? error.message : "Action failed");
      }
      return undefined;
    } finally {
      if (version === versionRef.current) setBusyAction(null);
    }
  }, []);
  const clearActionError = useCallback(() => setActionError(null), []);

  return { actionError, busyAction, clearActionError, run };
}
