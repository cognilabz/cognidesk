import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/server/db/client";
import { studioOutbox } from "@/server/db/schema";
import { deleteArtifact, putArtifact } from "@/server/artifacts";

export async function drainStudioOutbox(limit = 20) {
  const rows = await db.select().from(studioOutbox)
    .where(inArray(studioOutbox.status, ["pending", "failed"]))
    .orderBy(asc(studioOutbox.createdAt)).limit(limit);
  for (const row of rows) {
    const claimed = await db.update(studioOutbox).set({ status: "processing", attempts: row.attempts + 1, updatedAt: new Date() })
      .where(and(eq(studioOutbox.id, row.id), eq(studioOutbox.status, row.status)));
    if (claimed.rowsAffected !== 1) continue;
    try {
      const payload = JSON.parse(row.payloadJson) as { key: string; body?: string; contentType?: string };
      if (row.kind === "artifact.put") await putArtifact({ key: payload.key, body: payload.body ?? "", contentType: payload.contentType ?? "application/octet-stream" });
      else await deleteArtifact({ key: payload.key });
      await db.update(studioOutbox).set({ status: "completed", lastError: null, updatedAt: new Date() }).where(eq(studioOutbox.id, row.id));
    } catch (error) {
      await db.update(studioOutbox).set({ status: "failed", lastError: String(error).slice(0, 1000), updatedAt: new Date() }).where(eq(studioOutbox.id, row.id));
    }
  }
}
