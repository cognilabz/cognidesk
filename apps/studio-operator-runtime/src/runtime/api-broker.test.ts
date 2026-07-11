import { afterEach, describe, expect, it, vi } from "vitest";
import { buildBaseInstructions } from "./sandbox.js";
import { registerStudioApiBroker } from "./api-broker.js";

const nativeFetch = globalThis.fetch;

describe("operator Studio API broker", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the grant out of model-visible instructions", () => {
    const prompt = buildBaseInstructions("target-1", "http://127.0.0.1:1234/opaque");
    expect(prompt).toContain("http://127.0.0.1:1234/opaque");
    expect(prompt).not.toContain("secret-grant");
    expect(prompt).not.toContain("Authorization: Bearer");
  });

  it("forwards an allowed target-scoped request with server-side auth", async () => {
    const upstream = vi.fn(async (_url: string | URL | Request, init?: RequestInit) =>
      Response.json({ authorization: new Headers(init?.headers).get("authorization") }));
    vi.stubGlobal("fetch", upstream);
    const registration = await registerStudioApiBroker({ grant: "secret-grant", targetId: "target-1" });
    const response = await nativeFetch(`${registration.url}/api/studio/data`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetId: "target-1", capability: "cognidesk.agent", params: {} }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ authorization: "Bearer secret-grant" });
    expect(upstream).toHaveBeenCalledOnce();
    expect(upstream).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({
      signal: expect.any(AbortSignal),
    }));
    registration.revoke();
  });

  it("rejects revoked, expired, disallowed-method, and wrong-target requests", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true })));
    const revoked = await registerStudioApiBroker({ grant: "g", targetId: "target-1" });
    revoked.revoke();
    expect((await nativeFetch(`${revoked.url}/api/studio/introspection`)).status).toBe(401);

    const expired = await registerStudioApiBroker({ grant: "g", targetId: "target-1", ttlMs: -1 });
    expect((await nativeFetch(`${expired.url}/api/studio/introspection`)).status).toBe(401);

    const active = await registerStudioApiBroker({ grant: "g", targetId: "target-1" });
    expect((await nativeFetch(`${active.url}/api/studio/introspection`, { method: "DELETE" })).status).toBe(403);
    expect((await nativeFetch(`${active.url}/api/studio/data`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetId: "target-2" }),
    })).status).toBe(403);
    active.revoke();
  });
});
