import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

const tempDirs: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.clearAllMocks();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("Studio outbox", () => {
  it("dead-letters exhausted work and continues processing newer rows", async () => {
    const putArtifact = vi.fn(async ({ key }: { key: string }) => {
      if (key === "poison") throw new Error("permanent storage failure");
    });
    vi.doMock("@/server/artifacts", () => ({ putArtifact, deleteArtifact: vi.fn() }));
    const { db, schema, outbox } = await loadOutbox();
    const now = new Date();
    await db.insert(schema.studioOutbox).values([
      outboxRow("poison", "poison", now, outbox.STUDIO_OUTBOX_MAX_ATTEMPTS - 1),
      outboxRow("healthy", "healthy", new Date(now.getTime() + 1)),
    ]);

    await outbox.drainStudioOutbox();

    const rows = await db.select().from(schema.studioOutbox);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "poison", status: "dead_letter", attempts: 5, lastError: "Error: permanent storage failure" }),
      expect.objectContaining({ id: "healthy", status: "completed", attempts: 1, lastError: null }),
    ]));
    expect(putArtifact).toHaveBeenCalledTimes(2);
  });

  it("transitions previously exhausted failed rows without retrying them", async () => {
    const putArtifact = vi.fn();
    vi.doMock("@/server/artifacts", () => ({ putArtifact, deleteArtifact: vi.fn() }));
    const { db, schema, outbox } = await loadOutbox();
    const row = outboxRow("exhausted", "exhausted", new Date(), outbox.STUDIO_OUTBOX_MAX_ATTEMPTS);
    await db.insert(schema.studioOutbox).values({ ...row, status: "failed", lastError: "previous failure" });

    await outbox.drainStudioOutbox();

    const [stored] = await db.select().from(schema.studioOutbox).where(eq(schema.studioOutbox.id, "exhausted"));
    expect(stored).toMatchObject({ status: "dead_letter", attempts: 5, lastError: "previous failure" });
    expect(putArtifact).not.toHaveBeenCalled();
  });
});

function outboxRow(id: string, key: string, createdAt: Date, attempts = 0) {
  return {
    id,
    kind: "artifact.put" as const,
    payloadJson: JSON.stringify({ key, body: "body" }),
    status: "pending" as const,
    attempts,
    createdAt,
    updatedAt: createdAt,
  };
}

async function loadOutbox() {
  const tempDir = mkdtempSync(join(tmpdir(), "cognidesk-studio-outbox-"));
  tempDirs.push(tempDir);
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("STUDIO_APP_URL", "http://127.0.0.1:3000");
  vi.stubEnv("STUDIO_DATABASE_PROVIDER", "sqlite");
  vi.stubEnv("STUDIO_DATABASE_URL", `file:${join(tempDir, "studio.sqlite")}`);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-better-auth-secret");
  const [dbClient, schema, outbox] = await Promise.all([
    import("@/server/db/client"),
    import("@/server/db/schema"),
    import("./outbox"),
  ]);
  await dbClient.ensureStudioDatabase();
  return { db: dbClient.db, schema, outbox };
}
