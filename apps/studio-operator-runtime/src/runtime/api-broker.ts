import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

const allowed = new Map<string, ReadonlySet<string>>([
  ["/api/studio/introspection", new Set(["GET"])],
  ["/api/studio/configuration", new Set(["GET"])],
  ["/api/studio/conversations", new Set(["GET"])],
  ["/api/studio/data", new Set(["POST"])],
  ["/api/studio/dashboard-data", new Set(["POST"])],
  ["/api/studio/dashboards", new Set(["GET", "POST"])],
]);

type Registration = { grant: string; targetId: string; expiresAt: number };
const registrations = new Map<string, Registration>();
let brokerOriginPromise: Promise<string> | null = null;
const upstreamRequestTimeoutMs = 15_000;

export async function registerStudioApiBroker(input: { grant: string; targetId: string; ttlMs?: number }) {
  const key = randomBytes(32).toString("base64url");
  registrations.set(key, { grant: input.grant, targetId: input.targetId, expiresAt: Date.now() + (input.ttlMs ?? 5 * 60_000) });
  try {
    const origin = await brokerOrigin();
    return { url: `${origin}/${key}`, revoke: () => registrations.delete(key) };
  } catch (error) {
    registrations.delete(key);
    throw error;
  }
}

function brokerOrigin() {
  brokerOriginPromise ??= new Promise((resolve, reject) => {
    const server = createServer((request, response) => void handleBrokerRequest(request, response));
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.unref();
      const address = server.address();
      if (!address || typeof address === "string") return reject(new Error("Could not bind Studio API broker"));
      resolve(`http://127.0.0.1:${address.port}`);
    });
  });
  return brokerOriginPromise;
}

async function handleBrokerRequest(request: IncomingMessage, response: ServerResponse) {
  try {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const [, key, ...pathParts] = url.pathname.split("/");
    const registration = key ? registrations.get(key) : undefined;
    if (!registration || registration.expiresAt <= Date.now()) {
      if (key) registrations.delete(key);
      return reply(response, 401, { error: "Operator API broker capability is invalid or expired" });
    }
    const path = `/${pathParts.join("/")}`;
    const method = request.method ?? "GET";
    if (!allowed.get(path)?.has(method)) return reply(response, 403, { error: "Studio API route or method is not allowed by the operator broker" });
    const body = method === "GET" || method === "HEAD" ? undefined : await readBody(request);
    if (body && !bodyTargetsRegistration(body, registration.targetId)) return reply(response, 403, { error: "Studio target does not match the operator session" });
    const upstream = new URL(path, process.env.STUDIO_API_BASE_URL ?? "http://studio:3000");
    upstream.search = url.search;
    const headers = new Headers();
    if (request.headers["content-type"]) headers.set("content-type", String(request.headers["content-type"]));
    headers.set("authorization", `Bearer ${registration.grant}`);
    const result = await fetch(upstream, {
      method,
      headers,
      signal: AbortSignal.timeout(upstreamRequestTimeoutMs),
      ...(body ? { body } : {}),
    });
    response.statusCode = result.status;
    response.setHeader("content-type", result.headers.get("content-type") ?? "application/json");
    response.end(Buffer.from(await result.arrayBuffer()));
  } catch {
    reply(response, 502, { error: "Studio API broker request failed" });
  }
}

function bodyTargetsRegistration(body: Buffer, targetId: string) {
  try {
    const value = JSON.parse(body.toString("utf8")) as unknown;
    return !value || typeof value !== "object" || !("targetId" in value) || (value as { targetId?: unknown }).targetId === targetId;
  } catch { return false; }
}

async function readBody(request: IncomingMessage) {
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk); size += buffer.length;
    if (size > 1_000_000) throw new Error("Broker request body too large");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function reply(response: ServerResponse, status: number, body: unknown) {
  response.statusCode = status; response.setHeader("content-type", "application/json"); response.end(JSON.stringify(body));
}
