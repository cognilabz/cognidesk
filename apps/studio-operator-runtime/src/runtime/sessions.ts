import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import {
  StudioOperatorClientEventSchema,
  type StudioOperatorClientEvent,
  type StudioOperatorReasoningEffort,
} from "@cognidesk/studio-contracts";
import { CodexAppServerClient } from "../codex-client.js";
import type { CodexServerRequest } from "../codex-client.js";
import { buildBaseInstructions, modelForCodex, prepareSandbox } from "./sandbox.js";
import { send } from "./transport.js";
import type { OperatorSession, StudioClaims } from "./types.js";
import { registerStudioApiBroker } from "./api-broker.js";

export const codex = new CodexAppServerClient();
export const sessions = new Map<string, OperatorSession>();
export const threadToSession = new Map<string, string>();
const pendingApprovals = new Map<string, { requestId: number | string; method: string; sessionId: string }>();
const studioRequestTimeoutMs = 15_000;

export function handleCodexApprovalRequest(request: CodexServerRequest) {
  if (!request.method.includes("requestApproval") && request.method !== "applyPatchApproval" && request.method !== "execCommandApproval") return;
  const threadId = typeof request.params.threadId === "string" ? request.params.threadId : null;
  const sessionId = threadId ? threadToSession.get(threadId) : undefined;
  const session = sessionId ? sessions.get(sessionId) : undefined;
  if (!sessionId || !session || session.socket.readyState !== WebSocket.OPEN) {
    codex.resolveServerRequest(request.id, { decision: "decline" });
    return;
  }
  const approvalId = randomUUID();
  pendingApprovals.set(approvalId, { requestId: request.id, method: request.method, sessionId });
  const fileChange = request.method.includes("fileChange") || request.method === "applyPatchApproval";
  send(session.socket, {
    type: "approval.required", sessionId, approvalId,
    action: fileChange ? "modify_files" : "execute_command",
    title: fileChange ? "Approve workspace file changes" : "Approve command execution",
    payload: request.params,
  });
}

codex.onServerRequest(handleCodexApprovalRequest);

export async function handleClientMessage(socket: WebSocket, claims: StudioClaims, raw: string) {
  const value = JSON.parse(raw) as unknown;
  if (isStudioClaims(value)) return;
  const event = StudioOperatorClientEventSchema.parse(value);
  switch (event.type) {
    case "session.start":
      await startSession(socket, claims, event);
      break;
    case "turn.start":
      await startTurn(socket, claims, event);
      break;
    case "turn.interrupt":
      await interruptTurn(claims, event.sessionId);
      break;
    case "approval.resolve":
      resolveApproval(claims, event.sessionId, event.approvalId, event.approved);
      send(socket, {
        type: "activity",
        sessionId: event.sessionId,
        message: event.approved ? "Approval accepted." : "Approval rejected.",
        surface: "approvals",
      });
      break;
  }
}

function resolveApproval(claims: StudioClaims, sessionId: string, approvalId: string, approved: boolean) {
  const session = sessions.get(sessionId);
  if (!session) throw new Error("Operator session not found");
  assertCanAccessSession(claims, session);
  const pending = pendingApprovals.get(approvalId);
  if (!pending || pending.sessionId !== sessionId) throw new Error("Approval request not found or already resolved");
  pendingApprovals.delete(approvalId);
  codex.resolveServerRequest(pending.requestId, { decision: approved ? "accept" : "decline" });
}

async function startSession(
  socket: WebSocket,
  claims: StudioClaims,
  event: Extract<StudioOperatorClientEvent, { type: "session.start" }>,
) {
  const sessionId = event.sessionId ?? randomUUID();
  const existingSession = sessions.get(sessionId);
  if (existingSession) assertCanAccessSession(claims, existingSession);
  if (existingSession) {
    existingSession.socket = socket;
    send(socket, { type: "session.ready", sessionId, targetId: existingSession.targetId, modelId: existingSession.modelId });
    return;
  }
  const persisted = await assertPersistedSessionBinding(claims, sessionId, event.targetId);
  const sandboxPath = await prepareSandbox(sessionId);
  if (!claims.apiGrant) throw new Error("Operator runtime capability is missing");
  const broker = await registerStudioApiBroker({ grant: claims.apiGrant, targetId: event.targetId });
  const model = modelForCodex(event.modelId);
  let session: OperatorSession | undefined;
  try {
    const thread = persisted.runtimeSessionId
      ? await codex.resumeThread(persisted.runtimeSessionId)
      : await codex.startThread({
        cwd: sandboxPath,
        baseInstructions: buildBaseInstructions(event.targetId, broker.url),
        ...(model ? { model } : {}),
      });
    session = {
      sessionId,
      targetId: event.targetId,
      userId: claims.userId,
      sandboxPath,
      threadId: thread.thread.id,
      socket,
      revokeApiBroker: broker.revoke,
      ...(event.modelId ? { modelId: event.modelId } : {}),
      ...(event.reasoningEffort ? { reasoningEffort: event.reasoningEffort } : {}),
    };
    sessions.set(sessionId, session);
    threadToSession.set(thread.thread.id, sessionId);
    await persistRuntimeBinding(claims, sessionId, thread.thread.id, "active");
    send(socket, {
      type: "session.ready",
      sessionId,
      targetId: event.targetId,
      modelId: event.modelId,
    });
    if (event.message?.trim()) {
      const turn = await codex.startTurn({
        threadId: session.threadId,
        message: event.message,
        ...(model ? { model } : {}),
        ...(event.reasoningEffort ? { effort: effortForCodexAppServer(event.reasoningEffort) } : {}),
      });
      session.currentTurnId = turn.turn.id;
    }
  } catch (error) {
    if (session) {
      sessions.delete(sessionId);
      threadToSession.delete(session.threadId);
    }
    broker.revoke();
    throw error;
  }
}

async function assertPersistedSessionBinding(claims: StudioClaims, sessionId: string, targetId: string) {
  if (!claims.apiGrant) throw new Error("Operator runtime capability is missing");
  const base = process.env.STUDIO_API_BASE_URL ?? "http://studio:3000";
  const response = await fetch(`${base}/api/studio/operator/sessions/${encodeURIComponent(sessionId)}`, {
    headers: { authorization: `Bearer ${claims.apiGrant}` },
    signal: AbortSignal.timeout(studioRequestTimeoutMs),
  });
  if (!response.ok) throw new Error("Operator session binding was rejected by Studio");
  const body = await response.json() as { session?: { targetId?: string; userId?: string; runtimeSessionId?: string | null } };
  if (body.session?.targetId !== targetId || body.session?.userId !== claims.userId) {
    throw new Error("Operator session target or owner does not match the runtime capability");
  }
  return body.session;
}

async function persistRuntimeBinding(claims: StudioClaims, sessionId: string, runtimeSessionId: string, status: "active" | "completed" | "failed") {
  const base = process.env.STUDIO_API_BASE_URL ?? "http://studio:3000";
  const response = await fetch(`${base}/api/studio/operator/sessions/${encodeURIComponent(sessionId)}`, {
    method: "PUT", headers: { authorization: `Bearer ${claims.apiGrant}`, "content-type": "application/json" },
    body: JSON.stringify({ runtimeSessionId, status }),
    signal: AbortSignal.timeout(studioRequestTimeoutMs),
  });
  if (!response.ok) throw new Error("Studio rejected the operator runtime state transition");
}

async function startTurn(
  socket: WebSocket,
  claims: StudioClaims,
  event: Extract<StudioOperatorClientEvent, { type: "turn.start" }>,
) {
  let session = sessions.get(event.sessionId);
  if (!session) {
    await startSession(socket, claims, {
      type: "session.start",
      sessionId: event.sessionId,
      targetId: process.env.STUDIO_DEFAULT_TARGET_ID ?? "flight-demo-local",
      modelId: event.modelId,
      reasoningEffort: event.reasoningEffort,
    });
    session = sessions.get(event.sessionId);
  }
  if (!session) throw new Error("Operator session could not be started");
  assertCanAccessSession(claims, session);
  session.socket = socket;
  const model = modelForCodex(event.modelId ?? session.modelId);
  if (event.modelId) session.modelId = event.modelId;
  if (event.reasoningEffort) session.reasoningEffort = event.reasoningEffort;
  const turn = await codex.startTurn({
    threadId: session.threadId,
    message: event.message,
    ...(model ? { model } : {}),
    ...(session.reasoningEffort ? { effort: effortForCodexAppServer(session.reasoningEffort) } : {}),
  });
  session.currentTurnId = turn.turn.id;
}

function effortForCodexAppServer(effort: StudioOperatorReasoningEffort) {
  return effort === "minimal" ? "low" : effort;
}

export async function interruptTurn(claims: StudioClaims, sessionId: string) {
  const session = sessions.get(sessionId);
  if (!session) return;
  assertCanAccessSession(claims, session);
  if (!session.currentTurnId) return;
  await codex.interruptTurn(session.threadId, session.currentTurnId);
}

function assertCanAccessSession(claims: StudioClaims, session: OperatorSession) {
  if (session.userId === claims.userId || claims.role === "admin" || claims.permissions?.includes("admin:manage")) return;
  throw new Error("Operator session access denied");
}

function isStudioClaims(value: unknown): value is { type: "studio.claims" } {
  return Boolean(value && typeof value === "object" && "type" in value && value.type === "studio.claims");
}
