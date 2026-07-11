import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { admin, createAccessControl } from "better-auth/plugins";
import { and, eq, gt } from "drizzle-orm";
import { db, ensureStudioDatabase, libsql } from "@/server/db/client";
import { schema, session as sessionTable, studioAuditLog, user } from "@/server/db/schema";
import { studioEnv, studioTrustedOrigins } from "@/server/config";
import type { StudioRole } from "@cognidesk/studio-contracts";

const env = studioEnv();
const trustedOrigins = studioTrustedOrigins(env.appUrl);

const studioAdminStatements = {
  user: [
    "create",
    "list",
    "set-role",
    "ban",
    "delete",
    "set-password",
    "set-email",
    "get",
    "update",
  ],
  session: [
    "list",
    "revoke",
    "delete",
  ],
} as const;

const studioAdminAccessControl = createAccessControl(studioAdminStatements);
const studioAdminRole = studioAdminAccessControl.newRole(studioAdminStatements);
const studioUserRole = studioAdminAccessControl.newRole({
  user: [],
  session: [],
});

export const auth = betterAuth({
  baseURL: env.appUrl,
  secret: env.betterAuthSecret,
  trustedOrigins,
  database: drizzleAdapter(db, {
    provider: "sqlite",
    schema,
  }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    requireEmailVerification: false,
  },
  plugins: [
    admin({
      defaultRole: "viewer",
      adminRoles: ["admin"],
      ac: studioAdminAccessControl,
      roles: {
        viewer: studioUserRole,
        dashboard_editor: studioUserRole,
        operator: studioUserRole,
        admin: studioAdminRole,
      },
    }),
  ],
});

export type StudioAuthSession = typeof auth.$Infer.Session & {
  user: typeof auth.$Infer.Session.user & { role?: StudioRole };
  grantPermissions?: string[];
};

export async function getStudioSession(headers: Headers): Promise<StudioAuthSession | null> {
  const cookieSession = await auth.api.getSession({ headers }) as StudioAuthSession | null;
  if (cookieSession) return cookieSession;

  const token = bearerToken(headers);
  if (!token) return null;
  if (token.startsWith("sgr_")) return await getRuntimeGrantSession(token);
  await ensureStudioDatabase();
  const [row] = await db.select({
    session: sessionTable,
    user,
  })
    .from(sessionTable)
    .innerJoin(user, eq(sessionTable.userId, user.id))
    .where(and(eq(sessionTable.token, token), gt(sessionTable.expiresAt, new Date())))
    .limit(1);
  if (!row) return null;
  if (row.user.banned && (!row.user.banExpires || row.user.banExpires > new Date())) return null;
  if (isActivelyBanned(row.user)) return null;

  return {
    session: row.session,
    user: row.user,
  } as StudioAuthSession;
}

type RuntimeGrantPayload = {
  aud: "studio-api"; userId: string; role: StudioRole; permissions: string[];
  targetId: string; sessionId: string; expiresAt: number; jti: string;
};

export function createStudioRuntimeGrant(input: Omit<RuntimeGrantPayload, "aud" | "expiresAt" | "jti">, ttlMs = 5 * 60_000) {
  if (!env.operatorRuntimeSecret) throw new Error("Studio Operator Runtime authentication is not configured");
  const payload: RuntimeGrantPayload = { ...input, aud: "studio-api", expiresAt: Date.now() + ttlMs, jti: randomUUID() };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", env.operatorRuntimeSecret).update(encoded).digest("base64url");
  return `sgr_${encoded}.${signature}`;
}

async function getRuntimeGrantSession(token: string): Promise<StudioAuthSession | null> {
  if (!env.operatorRuntimeSecret) return null;
  const [encoded, supplied] = token.slice(4).split(".");
  if (!encoded || !supplied) return null;
  const expected = createHmac("sha256", env.operatorRuntimeSecret).update(encoded).digest("base64url");
  const a = Buffer.from(supplied); const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let payload: RuntimeGrantPayload;
  try { payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as RuntimeGrantPayload; } catch { return null; }
  if (payload.aud !== "studio-api" || payload.expiresAt <= Date.now() || !payload.userId || !payload.sessionId || !payload.targetId) return null;
  await ensureStudioDatabase();
  const [row] = await db.select().from(user).where(eq(user.id, payload.userId)).limit(1);
  if (!row || (row.banned && (!row.banExpires || row.banExpires > new Date()))) return null;
  return {
    session: { id: payload.jti, token: "", userId: row.id, expiresAt: new Date(payload.expiresAt), createdAt: new Date(), updatedAt: new Date(), ipAddress: null, userAgent: "studio-runtime-grant" },
    user: row,
    grantPermissions: payload.permissions,
  } as StudioAuthSession;
}

function isActivelyBanned(account: typeof user.$inferSelect, now = new Date()) {
  if (!account.banned) return false;
  return account.banExpires === null || account.banExpires > now;
}

export async function hasStudioUsers() {
  await ensureStudioDatabase();
  const [existing] = await db.select({ id: user.id }).from(user).limit(1);
  return Boolean(existing);
}

export interface CreateFirstBootAdminInput {
  email: string;
  password: string;
  name: string;
}

export type CreateFirstBootAdminResult =
  | { ok: true }
  | { ok: false; status: number; message: string };

let firstBootAdminCreation: Promise<CreateFirstBootAdminResult> | null = null;

export async function createFirstBootAdmin(input: CreateFirstBootAdminInput): Promise<CreateFirstBootAdminResult> {
  firstBootAdminCreation ??= createFirstBootAdminOnce(input).finally(() => {
    firstBootAdminCreation = null;
  });
  return firstBootAdminCreation;
}

export async function ensureBootstrapAdmin() {
  await ensureStudioDatabase();
  const [existing] = await db.select({ id: user.id }).from(user).limit(1);
  if (existing) return;

  const email = process.env.STUDIO_BOOTSTRAP_ADMIN_EMAIL?.trim();
  const password = process.env.STUDIO_BOOTSTRAP_ADMIN_PASSWORD?.trim();
  const name = process.env.STUDIO_BOOTSTRAP_ADMIN_NAME?.trim() || "Cognidesk Studio Admin";
  if (!email && !password) return;
  if (!email || !password) {
    throw new Error("STUDIO_BOOTSTRAP_ADMIN_EMAIL and STUDIO_BOOTSTRAP_ADMIN_PASSWORD must be configured together.");
  }

  if (!await acquireBootstrapLock()) return;
  try {
    await createAdminUser({ email, password, name }, "studio.bootstrap_admin.created");
    await completeBootstrapLock();
  } catch (error) {
    if (!await hasStudioUsers()) await releaseBootstrapLock();
    throw error;
  }
}

async function createFirstBootAdminOnce(input: CreateFirstBootAdminInput): Promise<CreateFirstBootAdminResult> {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  const password = input.password;
  if (!name) return { ok: false, status: 400, message: "Admin name is required." };
  if (!email || !email.includes("@")) return { ok: false, status: 400, message: "A valid admin email is required." };
  if (password.length < 8) return { ok: false, status: 400, message: "Admin password must be at least 8 characters." };
  if (await hasStudioUsers()) return { ok: false, status: 409, message: "Studio already has an admin user." };
  if (!await acquireBootstrapLock()) return { ok: false, status: 409, message: "Studio administrator setup is already in progress." };

  try {
    await createAdminUser({ email, password, name }, "studio.first_boot_admin.created");
    await completeBootstrapLock();
    return { ok: true };
  } catch (error) {
    if (!await hasStudioUsers()) await releaseBootstrapLock();
    return {
      ok: false,
      status: 400,
      message: error instanceof Error ? error.message : "Admin setup failed.",
    };
  }
}

async function acquireBootstrapLock() {
  const staleBefore = Date.now() - 5 * 60_000;
  await libsql.execute({ sql: "DELETE FROM studio_bootstrap_lock WHERE id = 1 AND status = 'creating' AND updated_at < ?", args: [staleBefore] });
  const result = await libsql.execute({ sql: "INSERT INTO studio_bootstrap_lock(id, status, updated_at) VALUES (1, 'creating', ?) ON CONFLICT(id) DO NOTHING", args: [Date.now()] });
  return result.rowsAffected === 1;
}
async function completeBootstrapLock() { await libsql.execute({ sql: "UPDATE studio_bootstrap_lock SET status = 'completed', updated_at = ? WHERE id = 1", args: [Date.now()] }); }
async function releaseBootstrapLock() { await libsql.execute("DELETE FROM studio_bootstrap_lock WHERE id = 1 AND status = 'creating'"); }

async function createAdminUser(input: CreateFirstBootAdminInput, auditAction: string) {
  await auth.api.signUpEmail({
    body: {
      email: input.email,
      password: input.password,
      name: input.name,
    },
  });
  await db.batch([
    db.update(user).set({ role: "admin" }).where(eq(user.email, input.email)),
    db.insert(studioAuditLog).values({
      id: randomUUID(),
      userId: null,
      targetId: null,
      action: auditAction,
      subjectType: "user",
      subjectId: input.email,
      metadataJson: JSON.stringify({ email: input.email }),
      createdAt: new Date(),
    }),
  ]);
}

function bearerToken(headers: Headers) {
  const value = headers.get("authorization");
  if (!value) return null;
  const match = value.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}
