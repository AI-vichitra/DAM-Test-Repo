import { and, eq } from "drizzle-orm";
import { files } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { enqueueIngestionJob, retryDeadLetterJob } from "~~/server/utils/ingestionQueue";
import { requireMinRole } from "~~/server/utils/permission";

export default defineEventHandler(async (event) => {
  const actor = await requireMinRole(event, "admin");
  if (actor.role !== "admin") {
    throw createError({ statusCode: 403, message: "Organization administrators only." });
  }

  const orgId = actor.organizationId || "org_default";
  const body = await readBody<{ fileId?: string; action?: "retry" | "dismiss" }>(event);
  const fileId = String(body?.fileId || "").trim();
  const action = body?.action === "dismiss" ? "dismiss" : "retry";

  if (!fileId) {
    throw createError({ statusCode: 400, message: "fileId is required." });
  }

  const db = useDrizzle();
  const [file] = await db
    .select()
    .from(files)
    .where(and(eq(files.id, fileId), eq(files.organizationId, orgId)))
    .limit(1);

  if (!file) {
    throw createError({ statusCode: 404, message: "File not found in your organization." });
  }

  const meta = { ...((file.assetMetadata as Record<string, any>) || {}) };
  delete meta.ingestionError;
  delete meta.failedStage;
  delete meta.failedAt;
  delete meta.movedToDLQ;
  delete meta.dlqTimestamp;

  if (action === "dismiss") {
    await db
      .update(files)
      .set({
        processingStatus: "skipped",
        assetMetadata: meta,
        updatedAt: new Date(),
      })
      .where(and(eq(files.id, fileId), eq(files.organizationId, orgId)));

    return {
      success: true,
      message: `Dismissed failed job status for ${file.name}.`,
    };
  }

  await db
    .update(files)
    .set({
      processingStatus: "pending_processing",
      assetMetadata: meta,
      updatedAt: new Date(),
    })
    .where(and(eq(files.id, fileId), eq(files.organizationId, orgId)));

  const retriedFromMemory = await retryDeadLetterJob(fileId);
  if (!retriedFromMemory) {
    await enqueueIngestionJob(
      {
        fileId: file.id,
        organizationId: orgId,
        departmentId: file.departmentId,
        blobPath: file.storagePath || file.path,
        contentType: file.contentType,
        retryCount: 0,
      },
      event,
    );
  }

  return {
    success: true,
    message: `Re-enqueued ingestion job for ${file.name}.`,
  };
});
