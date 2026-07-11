import { WebSocketServer } from "ws";
import { handleCodexNotification } from "./runtime/notifications.js";
import { claimsFromTrustedStudioHeaders } from "./runtime/auth.js";
import { codex, handleClientMessage } from "./runtime/sessions.js";
import { send } from "./runtime/transport.js";
import type { StudioClaims } from "./runtime/types.js";

const host = process.env.HOST ?? "127.0.0.1";
const port = Number(process.env.PORT ?? 4099);

const wss = new WebSocketServer({ host, port, path: "/ws" });
const connectionsByUser = new Map<string, number>();
codex.onNotification(handleCodexNotification);

wss.on("connection", (socket, request) => {
  let claims: StudioClaims;
  try {
    claims = claimsFromTrustedStudioHeaders(request.headers);
  } catch (error) {
    console.warn(`Rejected Studio Operator Runtime WebSocket: ${error instanceof Error ? error.message : String(error)}`);
    send(socket, {
      type: "error",
      message: "Studio Operator Runtime WebSocket authentication failed",
    });
    socket.close(1008, "Unauthorized");
    return;
  }
  const connectionCount = connectionsByUser.get(claims.userId) ?? 0;
  if (connectionCount >= 3) {
    send(socket, { type: "error", message: "Too many concurrent operator connections" });
    socket.close(1008, "Connection quota exceeded");
    return;
  }
  connectionsByUser.set(claims.userId, connectionCount + 1);
  socket.once("close", () => connectionsByUser.set(claims.userId, Math.max(0, (connectionsByUser.get(claims.userId) ?? 1) - 1)));

  send(socket, {
    type: "activity",
    message: "Studio Operator Runtime connected.",
    surface: "conversation",
  });

  let chain = Promise.resolve();
  let windowStartedAt = Date.now();
  let messagesInWindow = 0;
  socket.on("message", (data) => {
    if (Date.now() - windowStartedAt >= 1_000) { windowStartedAt = Date.now(); messagesInWindow = 0; }
    messagesInWindow += 1;
    if (messagesInWindow > 30) { socket.close(1008, "Message rate limit exceeded"); return; }
    chain = chain.then(() => handleClientMessage(socket, claims, data.toString())).catch((error) => {
      send(socket, {
        type: "error",
        message: error instanceof Error ? error.message : "Operator runtime error",
      });
    });
  });
});

console.log(`Cognidesk Studio Operator Runtime listening on ws://${host}:${port}/ws`);
