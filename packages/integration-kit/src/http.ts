import { IntegrationError, type IntegrationErrorCode } from "./errors.js";

export type ProviderHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type ProviderQueryValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly (string | number | boolean)[];

export interface ProviderJsonRequestInput {
  baseUrl: string;
  path: string;
  method?: ProviderHttpMethod;
  pathParams?: Record<string, string | number | boolean | undefined> | undefined;
  query?: Record<string, ProviderQueryValue> | undefined;
  body?: unknown;
  headers?: Record<string, string | undefined> | undefined;
  accessToken?: string | undefined;
  authorizationHeader?: string | undefined;
  apiKey?: string | undefined;
  apiKeyHeaderName?: string | undefined;
  idempotencyKey?: string | undefined;
  fetch?: typeof fetch | undefined;
  signal?: AbortSignal | undefined;
  timeoutMs?: number | undefined;
  retry?: number | ProviderJsonRetryOptions | undefined;
  providerName?: string | undefined;
}

export interface ProviderJsonRetryOptions {
  attempts?: number | undefined;
  statusCodes?: readonly number[] | undefined;
  baseDelayMs?: number | undefined;
  maxDelayMs?: number | undefined;
  /**
   * Retry mutating requests even when they do not carry an idempotency key.
   * Enable only when the provider guarantees that repeating the operation is safe.
   */
  retryUnsafeMethods?: boolean | undefined;
}

export class ProviderHttpError extends IntegrationError {
  readonly name = "ProviderHttpError";
  readonly status: number;
  readonly statusText: string;
  readonly payload: unknown;

  constructor(providerName: string, response: Response, payload: unknown) {
    const code = providerHttpErrorCode(response.status);
    super(code, `${providerName} request failed with ${response.status}.`, {
      provider: providerName,
      statusCode: response.status,
      retryable: DEFAULT_RETRYABLE_STATUS_CODES.some((status) => status === response.status),
      details: {
        statusText: response.statusText,
        ...(requestId(response) ? { requestId: requestId(response) } : {}),
      },
    });
    this.status = response.status;
    this.statusText = response.statusText;
    this.payload = payload;
  }
}

const DEFAULT_RETRY_ATTEMPTS = 3;
const DEFAULT_RETRYABLE_STATUS_CODES = [408, 409, 425, 429, 500, 502, 503, 504] as const;
const RETRYABLE_NETWORK_ERROR_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETDOWN",
  "ENETRESET",
  "ENETUNREACH",
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_SOCKET",
]);

export async function providerJsonRequest<T = unknown>(input: ProviderJsonRequestInput): Promise<T> {
  const attempts = retryAttempts(input.retry);
  let lastError: unknown;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetchProviderJsonResponse(input);
      return await parseProviderJsonResponse<T>(response, input.providerName ?? "Provider");
    } catch (error) {
      lastError = error;
      if (!shouldRetryProviderJsonRequest(error, input, attempt, attempts)) throw error;
      await delay(retryDelayMs(input.retry, attempt));
    }
  }

  throw lastError;
}

async function fetchProviderJsonResponse(input: ProviderJsonRequestInput): Promise<Response> {
  const body = input.body === undefined ? undefined : JSON.stringify(input.body);
  const timeout = providerRequestTimeout(input);
  try {
    return await (input.fetch ?? fetch)(providerRequestUrl(input), {
      method: input.method ?? "GET",
      headers: {
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
        ...(input.authorizationHeader ? { authorization: input.authorizationHeader } : {}),
        ...(!input.authorizationHeader && input.accessToken ? { authorization: `Bearer ${input.accessToken}` } : {}),
        ...(input.apiKey && input.apiKeyHeaderName ? { [input.apiKeyHeaderName]: input.apiKey } : {}),
        ...(input.idempotencyKey ? { "idempotency-key": input.idempotencyKey } : {}),
        ...input.headers,
      },
      ...(body ? { body } : {}),
      ...(timeout.signal ? { signal: timeout.signal } : {}),
    });
  } finally {
    timeout.cleanup();
  }
}

export function providerRequestUrl(input: Pick<ProviderJsonRequestInput, "baseUrl" | "path" | "pathParams" | "query">): string {
  const base = input.baseUrl.endsWith("/") ? input.baseUrl.slice(0, -1) : input.baseUrl;
  const expandedPath = expandProviderPath(input.path, input.pathParams ?? {});
  const path = expandedPath.startsWith("/") ? expandedPath : `/${expandedPath}`;
  const url = new URL(`${base}${path}`);
  for (const [key, value] of Object.entries(input.query ?? {})) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const item of value) url.searchParams.append(key, String(item));
    } else {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

function expandProviderPath(path: string, pathParams: Record<string, string | number | boolean | undefined>) {
  return path.replace(/\{([^}]+)\}/g, (_match, key: string) => {
    const value = pathParams[key];
    if (value === undefined) throw new Error(`Missing path parameter '${key}'.`);
    return encodeURIComponent(String(value));
  });
}

async function parseProviderJsonResponse<T>(response: Response, providerName: string): Promise<T> {
  const text = await response.text();
  const payload = text ? parseJson(text, providerName) : {};
  if (!response.ok) {
    throw new ProviderHttpError(providerName, response, payload);
  }
  return payload as T;
}

function providerRequestTimeout(input: ProviderJsonRequestInput) {
  if (!input.timeoutMs) return { signal: input.signal, cleanup: () => {} };

  const controller = new AbortController();
  let upstreamAbort: (() => void) | undefined;
  if (input.signal) {
    upstreamAbort = () => controller.abort(input.signal?.reason);
    if (input.signal.aborted) upstreamAbort();
    else input.signal.addEventListener("abort", upstreamAbort, { once: true });
  }

  const timer = setTimeout(() => controller.abort(new Error(`Provider request timed out after ${input.timeoutMs}ms.`)), input.timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (input.signal && upstreamAbort) input.signal.removeEventListener("abort", upstreamAbort);
    },
  };
}

function retryAttempts(retry: ProviderJsonRequestInput["retry"]): number {
  if (retry === undefined) return 1;
  if (typeof retry === "number") return Math.max(1, Math.floor(retry));
  return Math.max(1, Math.floor(retry.attempts ?? DEFAULT_RETRY_ATTEMPTS));
}

function shouldRetryProviderJsonRequest(
  error: unknown,
  input: ProviderJsonRequestInput,
  attempt: number,
  attempts: number,
): boolean {
  if (attempt >= attempts - 1) return false;
  if (input.signal?.aborted) return false;
  if (!isProviderRequestRetrySafe(input)) return false;

  const status = typeof error === "object" && error !== null && ("status" in error || "statusCode" in error)
    ? Number((error as { status?: unknown; statusCode?: unknown }).status ?? (error as { statusCode?: unknown }).statusCode)
    : undefined;
  if (status === undefined || Number.isNaN(status)) return isRetryableStatuslessError(error);

  const retry = typeof input.retry === "object" ? input.retry : undefined;
  const statusCodes = retry?.statusCodes ?? DEFAULT_RETRYABLE_STATUS_CODES;
  return statusCodes.includes(status);
}

function providerHttpErrorCode(status: number): IntegrationErrorCode {
  if (status === 401) return "provider-auth";
  if (status === 403) return "provider-permission";
  if (status === 408 || status === 504) return "provider-timeout";
  if (status === 429) return "provider-rate-limited";
  if (status >= 500) return "provider-unavailable";
  return "provider-validation";
}

function requestId(response: Response): string | undefined {
  return response.headers.get("request-id")
    ?? response.headers.get("x-request-id")
    ?? response.headers.get("x-correlation-id")
    ?? undefined;
}

function isProviderRequestRetrySafe(input: ProviderJsonRequestInput): boolean {
  if ((input.method ?? "GET") === "GET") return true;
  if (hasProviderIdempotencyKey(input)) return true;
  return typeof input.retry === "object" && input.retry.retryUnsafeMethods === true;
}

function hasProviderIdempotencyKey(input: ProviderJsonRequestInput): boolean {
  if (input.idempotencyKey?.trim()) return true;
  return Object.entries(input.headers ?? {}).some(([name, value]) =>
    name.toLowerCase() === "idempotency-key" && Boolean(value?.trim())
  );
}

function retryDelayMs(retry: ProviderJsonRequestInput["retry"], attempt: number): number {
  if (typeof retry !== "object" || retry === null) return 0;
  const base = retry.baseDelayMs ?? 0;
  const max = retry.maxDelayMs ?? Number.POSITIVE_INFINITY;
  return Math.min(max, base * 2 ** attempt);
}

function isRetryableStatuslessError(error: unknown): boolean {
  let current: unknown = error;
  while (typeof current === "object" && current !== null) {
    const candidate = current as {
      cause?: unknown;
      code?: unknown;
      message?: unknown;
      name?: unknown;
    };
    if (candidate.name === "AbortError" || candidate.name === "TimeoutError") return true;
    if (candidate.code && RETRYABLE_NETWORK_ERROR_CODES.has(String(candidate.code))) return true;
    if (typeof candidate.message === "string" && candidate.message.startsWith("Provider request timed out after ")) return true;
    current = candidate.cause;
  }
  return false;
}

function delay(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseJson(text: string, providerName: string) {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { raw: text, provider: providerName };
  }
}
