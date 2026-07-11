// @vitest-environment happy-dom

import { render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { PreviewDashboard } from "../types";
import { DashboardRenderer, dashboardRefreshErrorMessage } from "./dashboard-renderer";

const preview = {
  code: "",
  artifact: {
    id: "dashboard-1", version: 1, title: "Live dashboard", description: null, status: "draft",
    datasets: [{
      id: "live", title: "Live data", mode: "live", capturedAt: "2026-01-01T00:00:00Z", data: {},
      source: { capability: "cognidesk.conversations", targetId: "demo", params: {} },
    }],
    renderer: { spec: { widgets: [] } },
  },
} as unknown as NonNullable<PreviewDashboard>;

describe("DashboardRenderer live refresh", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("surfaces fetch failures without losing the rendered dashboard", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network unavailable")));
    render(<DashboardRenderer previewDashboard={preview} />);
    expect(screen.getByText("Live dashboard")).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/network unavailable/)).toBeTruthy());
  });

  it("uses a friendly fallback for validation errors without a message", () => {
    const error = new z.ZodError([]);
    Object.defineProperty(error, "message", { value: "" });
    expect(dashboardRefreshErrorMessage(error)).toBe("Dashboard data response was invalid");
  });

  it("aborts the active refresh when unmounted", async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn((_url, init: RequestInit) => {
      signal = init.signal as AbortSignal;
      return new Promise<Response>(() => undefined);
    }));
    const view = render(<DashboardRenderer previewDashboard={preview} />);
    await waitFor(() => expect(signal).toBeDefined());
    view.unmount();
    expect(signal?.aborted).toBe(true);
  });
});
