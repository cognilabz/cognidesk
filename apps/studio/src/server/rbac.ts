import {
  roleHasPermission,
  type StudioPermission,
  type StudioRole,
} from "@cognidesk/studio-contracts";
import type { StudioAuthSession } from "@/server/auth";
import { ZodError } from "zod";

export class StudioAuthError extends Error {
  constructor(
    message: string,
    readonly status = 401,
  ) {
    super(message);
  }
}

export function userRole(session: StudioAuthSession): StudioRole {
  const role = session.user.role;
  if (role === "viewer" || role === "dashboard_editor" || role === "operator" || role === "admin") return role;
  return "viewer";
}

export function requirePermission(session: StudioAuthSession | null, permission: StudioPermission) {
  if (!session) throw new StudioAuthError("Authentication required", 401);
  if (session.grantPermissions && !session.grantPermissions.includes(permission)) {
    throw new StudioAuthError("Capability does not allow this operation", 403);
  }
  if (!roleHasPermission(userRole(session), permission)) {
    throw new StudioAuthError("Permission denied", 403);
  }
}

export function authErrorResponse(error: unknown) {
  if (error instanceof StudioAuthError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof ZodError) {
    const issues = error.issues.map(({ path, message }) => ({ path, message }));
    return Response.json({ error: "Invalid request", issues }, { status: 400 });
  }
  const requestId = crypto.randomUUID();
  console.error(`[${requestId}] Studio request failed`, error);
  return Response.json({ error: "Request failed", requestId }, { status: 500 });
}
