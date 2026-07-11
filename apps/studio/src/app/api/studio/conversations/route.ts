import { headers } from "next/headers";
import { getStudioSession } from "@/server/auth";
import { authErrorResponse, requirePermission, StudioAuthError } from "@/server/rbac";
import { fetchTargetConversations } from "@/server/target";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const session = await getStudioSession(await headers());
    requirePermission(session, "studio:view");
    const url = new URL(request.url);
    const limit = integerParam(url.searchParams.get("limit"), 1, 1000);
    const offset = integerParam(url.searchParams.get("offset"), 0, 1000);
    const conversations = await fetchTargetConversations({
      ...(limit !== undefined ? { limit } : {}),
      ...(offset !== undefined ? { offset } : {}),
    });
    return Response.json({
      conversations,
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}

export function integerParam(value: string | null, min: number, max: number) {
  if (value === null) return undefined;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new StudioAuthError(`Query parameter must be an integer between ${min} and ${max}`, 400);
  }
  return parsed;
}
