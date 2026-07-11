// @vitest-environment happy-dom

import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { usePollingResource } from "./use-polling-resource";

describe("usePollingResource", () => {
  it("retains the last successful value when a refresh fails", async () => {
    const load = vi.fn<() => Promise<number>>()
      .mockResolvedValueOnce(7)
      .mockRejectedValueOnce(new Error("offline"));
    const { result, unmount } = renderHook(() => usePollingResource({ intervalMs: 60_000, load }));

    await waitFor(() => expect(result.current.data).toBe(7));
    await act(async () => { await result.current.refresh(); });

    expect(result.current.data).toBe(7);
    expect(result.current.error).toBe("offline");
    unmount();
  });

  it("aborts and ignores a superseded request", async () => {
    let resolveFirst: ((value: number) => void) | undefined;
    const first = new Promise<number>((resolve) => { resolveFirst = resolve; });
    const load = vi.fn<(signal: AbortSignal) => Promise<number>>()
      .mockImplementationOnce(() => first)
      .mockResolvedValueOnce(2);
    const { result, unmount } = renderHook(() => usePollingResource({ intervalMs: 60_000, load }));

    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    await act(async () => { await result.current.refresh(); });
    expect(result.current.data).toBe(2);

    await act(async () => { resolveFirst?.(1); await first; });
    expect(result.current.data).toBe(2);
    unmount();
  });

  it("aborts the active request on unmount", async () => {
    let signal: AbortSignal | undefined;
    const load = vi.fn((nextSignal: AbortSignal) => {
      signal = nextSignal;
      return new Promise<number>(() => undefined);
    });
    const { unmount } = renderHook(() => usePollingResource({ intervalMs: 60_000, load }));
    await waitFor(() => expect(signal).toBeDefined());

    unmount();
    expect(signal?.aborted).toBe(true);
  });
});
