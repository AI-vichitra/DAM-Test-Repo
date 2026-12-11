import { and, desc, eq, isNull } from "drizzle-orm";
import { files } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { getDeadLetterJobs } from "~~/server/utils/ingestionQueue";
import { requireMinRole } from "~~/server/utils/permission";

export default defineEventHandler(async (event) => {
  const actor = await requireMinRole(event, "admin");
  if (actor.role !== "admin") {
    throw createError({ statusCode: 403, message: "Organization administrators only." });
  }

  const orgId = actor.organizationId || "org_default";
  const db = useDrizzle();

  const orgMemoryJobs = getDeadLetterJobs().filter(
    (record) => record.job.organizationId === orgId,
  );
  const memoryMap = new Map(orgMemoryJobs.map((record) => [record.job.fileId, record]));

  const failedDbFiles = await db
    .select({
      id: files.id,
      name: files.name,
      path: files.path,
      storagePath: files.storagePath,
      contentType: files.contentType,
      departmentId: files.departmentId,
      organizationId: files.organizationId,
      updatedAt: files.updatedAt,
      assetMetadata: files.assetMetadata,
    })
    .from(files)
    .where(and(
      eq(files.organizationId, orgId),
      eq(files.processingStatus, "failed"),
      isNull(files.deletedAt),
    ))
    .orderBy(desc(files.updatedAt));

  const jobsMap = new Map<string, any>();

  for (const record of orgMemoryJobs) {
    jobsMap.set(record.job.fileId, {
      fileId: record.job.fileId,
      fileName: record.job.blobPath.split("/").pop() || record.job.fileId,
      contentType: record.job.contentType,
      departmentId: record.job.departmentId,
      failedStage: "dlq_exhausted",
      failedReason: record.failedReason,
      movedToDlqAt: record.movedToDlqAt,
      totalAttempts: record.totalAttempts,
      source: "queue" as const,
      job: record.job,
    });
  }

  for (const file of failedDbFiles) {
    const meta = (file.assetMetadata as Record<string, any>) || {};
    const existing = memoryMap.get(file.id);
    jobsMap.set(file.id, {
      fileId: file.id,
      fileName: file.name,
      path: file.path,
      contentType: file.contentType,
      departmentId: file.departmentId,
      failedStage: meta.failedStage || (existing ? "dlq_exhausted" : "failed"),
      failedReason:
        existing?.failedReason ||
        meta.ingestionError ||
        "Ingestion pipeline failed.",
      movedToDlqAt:
        existing?.movedToDlqAt ||
        meta.dlqTimestamp ||
        file.updatedAt?.toISOString?.() ||
        new Date().toISOString(),
      totalAttempts:
        existing?.totalAttempts ||
        meta.totalRetryAttempts ||
        1,
      source: existing ? ("queue" as const) : ("database" as const),
      job: existing?.job || {
        fileId: file.id,
        organizationId: file.organizationId,
        departmentId: file.departmentId,
        blobPath: file.storagePath || file.path,
        contentType: file.contentType,
      },
    });
  }

  const jobs = Array.from(jobsMap.values());
  return {
    success: true,
    count: jobs.length,
    jobs,
  };
});
