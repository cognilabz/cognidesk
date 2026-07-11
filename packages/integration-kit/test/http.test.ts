import { describe, expect, it, vi } from "vitest";
import {
  ProviderHttpError,
  providerJsonRequest,
  providerRequestUrl,
} from "../src/http.js";
import { integrationErrorToJSON } from "../src/errors.js";

describe("providerJsonRequest", () => {
  it("builds encoded provider request URLs", () => {
    expect(providerRequestUrl({
      baseUrl: "https://provider.example/api/",
      path: "/tickets/{ticketId}/comments",
      pathParams: { ticketId: "T 1/2" },
      query: { limit: 20, tag: ["vip", "refund"], empty: undefined },
    })).toBe("https://provider.example/api/tickets/T%201%2F2/comments?limit=20&tag=vip&tag=refund");
  });

  it("retries configured transient provider failures", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "busy" }), { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    await expect(providerJsonRequest({
      baseUrl: "https://provider.example",
      path: "/tickets",
      fetch: fetchMock,
      providerName: "Example",
      retry: { attempts: 2 },
    })).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("exposes typed provider errors with stable metadata", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ secret: "provider-body" }), {
      status: 429,
      headers: { "x-request-id": "req_123" },
    }));

    const error = await providerJsonRequest({
      baseUrl: "https://provider.example",
      path: "/tickets",
      fetch: fetchMock,
      providerName: "Example",
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ProviderHttpError);
    expect(error).toMatchObject({
      name: "ProviderHttpError",
      code: "provider-rate-limited",
      status: 429,
      statusCode: 429,
      retryable: true,
      details: { requestId: "req_123" },
    });
    expect(integrationErrorToJSON(error as ProviderHttpError)).toMatchObject({
      name: "ProviderHttpError",
      code: "provider-rate-limited",
      statusCode: 429,
    });
  });

  it("retries object-form retry options when attempts are omitted", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "rate limited" }), { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    await expect(providerJsonRequest({
      baseUrl: "https://provider.example",
      path: "/tickets",
      fetch: fetchMock,
      providerName: "Example",
      retry: { statusCodes: [429] },
    })).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry arbitrary statusless errors", async () => {
    const error = new Error("Unexpected response handling failure.");
    const fetchMock = vi.fn().mockRejectedValue(error);

    await expect(providerJsonRequest({
      baseUrl: "https://provider.example",
      path: "/tickets",
      fetch: fetchMock,
      retry: { attempts: 3 },
    })).rejects.toBe(error);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries statusless timeout errors", async () => {
    const timeoutError = Object.assign(new Error("The operation timed out."), { name: "TimeoutError" });
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(timeoutError)
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    await expect(providerJsonRequest({
      baseUrl: "https://provider.example",
      path: "/tickets",
      fetch: fetchMock,
      retry: { attempts: 2 },
    })).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry a POST after a transient provider response", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "busy" }), { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    await expect(providerJsonRequest({
      baseUrl: "https://provider.example",
      path: "/tickets",
      method: "POST",
      body: { subject: "Duplicate-sensitive ticket" },
      fetch: fetchMock,
      providerName: "Example",
      retry: { attempts: 2 },
    })).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry a POST after a transient network failure", async () => {
    const error = Object.assign(new Error("socket reset"), { code: "ECONNRESET" });
    const fetchMock = vi.fn().mockRejectedValue(error);

    await expect(providerJsonRequest({
      baseUrl: "https://provider.example",
      path: "/tickets",
      method: "POST",
      fetch: fetchMock,
      retry: { attempts: 2 },
    })).rejects.toBe(error);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a POST protected by an idempotency key header", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("socket reset"), { code: "ECONNRESET" }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    await expect(providerJsonRequest({
      baseUrl: "https://provider.example",
      path: "/tickets",
      method: "POST",
      body: { subject: "Idempotent ticket" },
      headers: { "Idempotency-Key": "ticket-123" },
      fetch: fetchMock,
      retry: { attempts: 2 },
    })).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("allows an explicit opt-in to retry unsafe methods", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "rate limited" }), { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    await expect(providerJsonRequest({
      baseUrl: "https://provider.example",
      path: "/provider-guaranteed-idempotent-action",
      method: "POST",
      fetch: fetchMock,
      retry: { attempts: 2, retryUnsafeMethods: true },
    })).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("uses exponential retry delays when maxDelayMs is omitted", async () => {
    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "busy" }), { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "busy" }), { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const request = providerJsonRequest({
      baseUrl: "https://provider.example",
      path: "/tickets",
      fetch: fetchMock,
      retry: { attempts: 3, baseDelayMs: 10 },
    });

    await vi.advanceTimersByTimeAsync(10);
    await vi.advanceTimersByTimeAsync(20);
    await expect(request).resolves.toEqual({ ok: true });

    expect(setTimeoutSpy.mock.calls.map((call) => call[1])).toEqual([10, 20]);
    setTimeoutSpy.mockRestore();
    vi.useRealTimers();
  });

  it("passes abort signals to the fetch implementation", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(async (_url: URL | RequestInfo, init?: RequestInit) => {
      expect(init?.signal).toBe(controller.signal);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    await expect(providerJsonRequest({
      baseUrl: "https://provider.example",
      path: "/readiness",
      fetch: fetchMock,
      signal: controller.signal,
    })).resolves.toEqual({ ok: true });
  });
});
