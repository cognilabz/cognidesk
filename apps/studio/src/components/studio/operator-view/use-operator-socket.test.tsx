// @vitest-environment happy-dom

import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useOperatorSocket } from "./use-operator-socket";

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: FakeWebSocket[] = [];
  readyState = FakeWebSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  close = vi.fn(() => { this.readyState = FakeWebSocket.CLOSED; });
  constructor(public url: string) { FakeWebSocket.instances.push(this); }
  open() { this.readyState = FakeWebSocket.OPEN; this.onopen?.(); }
}

describe("useOperatorSocket", () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeWebSocket);
  });

  it("shares an in-flight connection and closes it on unmount", async () => {
    const { result, unmount } = renderHook(() => useOperatorSocket({
      parseEvent: (value) => value,
      onEvent: vi.fn(),
      onUnexpectedClose: vi.fn(),
    }));
    let first!: Promise<WebSocket>;
    let second!: Promise<WebSocket>;
    act(() => { first = result.current.connect(); second = result.current.connect(); });
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(first).toBe(second);
    act(() => FakeWebSocket.instances[0]?.open());
    await first;

    const socket = FakeWebSocket.instances[0];
    unmount();
    expect(socket?.close).toHaveBeenCalledWith(1000, "Studio view closed");
  });
});
