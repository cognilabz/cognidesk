import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { prepareSandbox } from "./sandbox.js";
import { codex, handleClientMessage, handleCodexApprovalRequest, sessions, threadToSession } from "./sessions.js";
import type { OperatorSession, StudioClaims } from "./types.js";

const { registerStudioApiBroker, revokeApiBroker } = vi.hoisted(() => {
  const revokeApiBroker = vi.fn();
  return {
    revokeApiBroker,
    registerStudioApiBroker: vi.fn(async () => ({
      url: "http://127.0.0.1:1234/opaque",
      revoke: revokeApiBroker,
    })),
  };
});

vi.mock("./api-broker.js", () => ({ registerStudioApiBroker }));

vi.mock("./sandbox.js", () => {
  return {
    buildBaseInstructions: vi.fn((targetId: string, apiGrant?: string) => `${targetId}:${apiGrant ?? ""}`),
    modelForCodex: vi.fn((modelId?: string) => modelId === "codex-default" ? undefined : modelId),
    prepareSandbox: vi.fn(async (sessionId: string) => `/tmp/cognidesk-test/${sessionId}`),
  };
});

const socket = { readyState: WebSocket.OPEN, send: vi.fn() } as unknown as WebSocket;
const sessionId = "11111111-1111-4111-8111-111111111111";

describe("operator runtime session authorization", () => {
  beforeEach(() => {
    sessions.clear();
    threadToSession.clear();
    vi.mocked(prepareSandbox).mockClear();
    registerStudioApiBroker.mockClear();
    revokeApiBroker.mockClear();
    vi.spyOn(codex, "startThread").mockResolvedValue({ thread: { id: "new-thread" }, model: "codex-default" });
    vi.spyOn(codex, "startTurn").mockResolvedValue({ turn: { id: "next-turn" } });
    vi.spyOn(codex, "interruptTurn").mockResolvedValue(undefined);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ session: { targetId: "target-1", userId: "owner" } }), { status: 200 })));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lets the owning user resume an in-memory session turn", async () => {
    sessions.set(sessionId, session({ userId: "owner" }));

    await handleClientMessage(socket, claims({ userId: "owner" }), JSON.stringify({
      type: "turn.start",
      sessionId,
      message: "continue",
    }));

    expect(codex.startTurn).toHaveBeenCalledWith(expect.objectContaining({
      threadId: "thread-1",
      message: "continue",
    }));
    expect(sessions.get(sessionId)?.currentTurnId).toBe("next-turn");
  });

  it("normalizes minimal reasoning effort for the Codex app-server", async () => {
    sessions.set(sessionId, session({ userId: "owner" }));

    await handleClientMessage(socket, claims({ userId: "owner" }), JSON.stringify({
      type: "turn.start",
      sessionId,
      message: "continue",
      reasoningEffort: "minimal",
    }));

    expect(codex.startTurn).toHaveBeenCalledWith(expect.objectContaining({
      effort: "low",
      message: "continue",
    }));
    expect(sessions.get(sessionId)?.reasoningEffort).toBe("minimal");
  });

  it("blocks a non-owner from resuming or interrupting an in-memory session", async () => {
    sessions.set(sessionId, session({ userId: "owner", currentTurnId: "turn-1" }));

    await expect(handleClientMessage(socket, claims({ userId: "intruder" }), JSON.stringify({
      type: "turn.start",
      sessionId,
      message: "take over",
    }))).rejects.toThrow("Operator session access denied");

    await expect(handleClientMessage(socket, claims({ userId: "intruder" }), JSON.stringify({
      type: "turn.interrupt",
      sessionId,
    }))).rejects.toThrow("Operator session access denied");

    expect(codex.startTurn).not.toHaveBeenCalled();
    expect(codex.interruptTurn).not.toHaveBeenCalled();
  });

  it("lets an admin interrupt another user's in-memory session", async () => {
    sessions.set(sessionId, session({ userId: "owner", currentTurnId: "turn-1" }));

    await handleClientMessage(socket, claims({ userId: "admin", role: "admin" }), JSON.stringify({
      type: "turn.interrupt",
      sessionId,
    }));

    expect(codex.interruptTurn).toHaveBeenCalledWith("thread-1", "turn-1");
  });

  it("lets a caller with admin scope resume another user's in-memory session", async () => {
    sessions.set(sessionId, session({ userId: "owner" }));

    await handleClientMessage(socket, claims({
      userId: "scoped",
      permissions: ["admin:manage"],
    }), JSON.stringify({
      type: "turn.start",
      sessionId,
      message: "authorized takeover",
    }));

    expect(codex.startTurn).toHaveBeenCalledWith(expect.objectContaining({
      threadId: "thread-1",
      message: "authorized takeover",
    }));
  });

  it("resumes an existing session idempotently without orphaning its thread", async () => {
    sessions.set(sessionId, session({ userId: "owner", threadId: "old-thread" }));
    threadToSession.set("old-thread", sessionId);

    await handleClientMessage(socket, claims({ userId: "owner" }), JSON.stringify({
      type: "session.start",
      sessionId,
      targetId: "target-2",
      modelId: "gpt-5",
    }));

    expect(prepareSandbox).not.toHaveBeenCalled();
    expect(codex.startThread).not.toHaveBeenCalled();
    expect(sessions.get(sessionId)).toEqual(expect.objectContaining({
      sessionId,
      targetId: "target-1",
      userId: "owner",
      threadId: "old-thread",
    }));
    expect(threadToSession.get("old-thread")).toBe(sessionId);
  });

  it("blocks a non-owner from overwriting an existing session id", async () => {
    const existing = session({ userId: "owner", threadId: "old-thread" });
    sessions.set(sessionId, existing);
    threadToSession.set("old-thread", sessionId);

    await expect(handleClientMessage(socket, claims({ userId: "intruder" }), JSON.stringify({
      type: "session.start",
      sessionId,
      targetId: "target-2",
      message: "hijack",
    }))).rejects.toThrow("Operator session access denied");

    expect(prepareSandbox).not.toHaveBeenCalled();
    expect(codex.startThread).not.toHaveBeenCalled();
    expect(codex.startTurn).not.toHaveBeenCalled();
    expect(sessions.get(sessionId)).toBe(existing);
    expect(threadToSession.get("old-thread")).toBe(sessionId);
  });

  it("lets an admin attach to but not overwrite another user's existing session", async () => {
    sessions.set(sessionId, session({ userId: "owner", threadId: "old-thread" }));

    await handleClientMessage(socket, claims({
      userId: "scoped",
      permissions: ["admin:manage"],
    }), JSON.stringify({
      type: "session.start",
      sessionId,
      targetId: "target-2",
    }));

    expect(codex.startThread).not.toHaveBeenCalled();
    expect(sessions.get(sessionId)).toEqual(expect.objectContaining({
      targetId: "target-1",
      userId: "owner",
      threadId: "old-thread",
    }));
  });

  it("rejects path-like session ids before preparing a sandbox", async () => {
    await expect(handleClientMessage(socket, claims(), JSON.stringify({
      type: "session.start",
      sessionId: "../outside",
      targetId: "target-1",
    }))).rejects.toThrow();

    await expect(handleClientMessage(socket, claims(), JSON.stringify({
      type: "turn.start",
      sessionId: "../outside",
      message: "continue",
    }))).rejects.toThrow();

    expect(prepareSandbox).not.toHaveBeenCalled();
    expect(codex.startThread).not.toHaveBeenCalled();
  });

  it("sets deadlines on Studio binding reads and writes", async () => {
    const fetchMock = vi.mocked(fetch);

    await handleClientMessage(socket, claims(), JSON.stringify({
      type: "session.start",
      sessionId,
      targetId: "target-1",
    }));

    expect(fetchMock).toHaveBeenNthCalledWith(1, expect.any(String), expect.objectContaining({
      signal: expect.any(AbortSignal),
    }));
    expect(fetchMock).toHaveBeenNthCalledWith(2, expect.any(String), expect.objectContaining({
      method: "PUT",
      signal: expect.any(AbortSignal),
    }));
  });

  it("revokes the API broker and removes partial state when startup fails", async () => {
    vi.mocked(codex.startThread).mockRejectedValueOnce(new Error("app-server unavailable"));

    await expect(handleClientMessage(socket, claims(), JSON.stringify({
      type: "session.start",
      sessionId,
      targetId: "target-1",
    }))).rejects.toThrow("app-server unavailable");

    expect(revokeApiBroker).toHaveBeenCalledOnce();
    expect(sessions.has(sessionId)).toBe(false);
    expect(threadToSession.has("new-thread")).toBe(false);
  });

  it("revokes the API broker and rolls back maps when persistence fails", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ session: { targetId: "target-1", userId: "owner" } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 500 }));

    await expect(handleClientMessage(socket, claims(), JSON.stringify({
      type: "session.start",
      sessionId,
      targetId: "target-1",
    }))).rejects.toThrow("Studio rejected");

    expect(revokeApiBroker).toHaveBeenCalledOnce();
    expect(sessions.has(sessionId)).toBe(false);
    expect(threadToSession.has("new-thread")).toBe(false);
  });

  it("declines approvals when the client socket is already closed", () => {
    const closedSocket = { readyState: WebSocket.CLOSED, send: vi.fn() } as unknown as WebSocket;
    sessions.set(sessionId, session({ socket: closedSocket }));
    threadToSession.set("thread-1", sessionId);
    const resolve = vi.spyOn(codex, "resolveServerRequest").mockImplementation(() => undefined);

    handleCodexApprovalRequest({
      id: 42,
      method: "execCommandApproval",
      params: { threadId: "thread-1" },
    });

    expect(resolve).toHaveBeenCalledWith(42, { decision: "decline" });
    expect(closedSocket.send).not.toHaveBeenCalled();
  });
});

function claims(overrides: Partial<StudioClaims> = {}): StudioClaims {
  return {
    userId: "owner",
    role: "operator",
    apiGrant: "test-runtime-grant",
    ...overrides,
  };
}

function session(overrides: Partial<OperatorSession> = {}): OperatorSession {
  return {
    sessionId,
    targetId: "target-1",
    userId: "owner",
    sandboxPath: "/tmp/cognidesk-test",
    threadId: "thread-1",
    socket,
    ...overrides,
  };
}
