// @vitest-environment happy-dom

import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useAsyncAction } from "./use-async-action";

describe("useAsyncAction", () => {
  it("exposes busy and error state for a failed mutation", async () => {
    let reject: ((error: Error) => void) | undefined;
    const pending = new Promise<void>((_resolve, nextReject) => { reject = nextReject; });
    const { result } = renderHook(useAsyncAction);
    let run!: Promise<void | undefined>;
    act(() => { run = result.current.run("publish", () => pending); });
    expect(result.current.busyAction).toBe("publish");

    await act(async () => { reject?.(new Error("publish failed")); await run; });
    expect(result.current.busyAction).toBeNull();
    expect(result.current.actionError).toBe("publish failed");
  });

  it("does not let an older action clear the latest busy state", async () => {
    let resolveOld: (() => void) | undefined;
    let resolveLatest: (() => void) | undefined;
    const old = new Promise<void>((resolve) => { resolveOld = resolve; });
    const latest = new Promise<void>((resolve) => { resolveLatest = resolve; });
    const { result } = renderHook(useAsyncAction);
    act(() => { void result.current.run("old", () => old); void result.current.run("latest", () => latest); });
    await act(async () => { resolveOld?.(); await old; });
    expect(result.current.busyAction).toBe("latest");
    await act(async () => { resolveLatest?.(); await latest; });
    expect(result.current.busyAction).toBeNull();
  });
});
