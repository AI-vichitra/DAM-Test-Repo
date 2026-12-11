import { and, eq, inArray } from "drizzle-orm";
import { files, pipelineAuditLogs } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { requireFilePermission } from "~~/server/utils/permission";

export default defineEventHandler(async (event) => {
  const user = await requireFilePermission(event, "canView");
  const orgId = (user as any).organizationId || "org_default";

  const query = getQuery(event);
  const fileIdsRaw = String(query.fileIds || "").trim();

  if (!fileIdsRaw) {
    throw createError({ status: 400, message: "fileIds parameter is required." });
  }

  const ids = fileIdsRaw.split(",").map((id) => id.trim()).filter(Boolean);
  if (ids.length === 0) {
    return { success: true, statuses: [] };
  }

  const db = useDrizzle();
  const fileRecords = await db
    .select({
      id: files.id,
      name: files.name,
      departmentId: files.departmentId,
      processingStatus: files.processingStatus,
      updatedAt: files.updatedAt,
      assetMetadata: files.assetMetadata,
    })
    .from(files)
    .where(and(inArray(files.id, ids), eq(files.organizationId, orgId)));

  const allowedRecords = (user as any).role === "admin"
    ? fileRecords
    : fileRecords.filter(
        (file) => !file.departmentId || (user as any).accessibleDepartmentIds?.includes(file.departmentId)
      );

  const allowedIds = allowedRecords.map((f) => f.id);
  const auditEvents = allowedIds.length > 0
    ? await db
        .select()
        .from(pipelineAuditLogs)
        .where(and(inArray(pipelineAuditLogs.fileId, allowedIds), eq(pipelineAuditLogs.organizationId, orgId)))
    : [];

  const auditMap = new Map<string, typeof auditEvents>();
  for (const ev of auditEvents) {
    const list = auditMap.get(ev.fileId) || [];
    list.push(ev);
    auditMap.set(ev.fileId, list);
  }

  const statuses = allowedRecords.map((file) => ({
    fileId: file.id,
    fileName: file.name,
    processingStatus: file.processingStatus,
    updatedAt: file.updatedAt,
    metadata: file.assetMetadata,
    timeline: auditMap.get(file.id) || [],
  }));

  return {
    success: true,
    statuses,
  };
});
