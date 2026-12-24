import { updateFileMetadata } from "~~/server/utils/db";
import { requireFileDepartmentAccess, requireFilePermission } from "~~/server/utils/permission";
import { and, eq, isNull, ne } from "drizzle-orm";
import { files } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

export default defineEventHandler(async (event) => {
  const user = await requireFilePermission(event, "canEditMetadata");
  const orgId = (user as any).organizationId || "org_default";
  const { id } = getRouterParams(event);
  await requireFileDepartmentAccess(user, id);

  const body = await readBody<{
    tags?: string[];
    customMetadata?: Record<string, any>;
    sourceFileId?: string | null;
    description?: string;
  }>(event);

  let sourceFileId: string | null | undefined;
  if (body.sourceFileId !== undefined) {
    sourceFileId = body.sourceFileId?.trim() || null;
    if (sourceFileId === id) throw createError({ status: 400, message: "An asset cannot be its own source." });
    if (sourceFileId) {
      const [source] = await useDrizzle().select({ id: files.id }).from(files).where(and(eq(files.id, sourceFileId), eq(files.organizationId, orgId), ne(files.type, "folder"), isNull(files.deletedAt))).limit(1);
      if (!source) throw createError({ status: 404, message: "Source asset not found in this organization." });
      await requireFileDepartmentAccess(user, source.id);
    }
    await useDrizzle().update(files).set({ sourceFileId }).where(and(eq(files.id, id), eq(files.organizationId, orgId)));
  }
  const updated = await updateFileMetadata(id, orgId, {
    tags: body.tags,
    customMetadata: body.customMetadata,
    description: body.description?.trim(),
  });

  if (!updated) {
    throw createError({ status: 404, message: "File not found." });
  }
  await logOrganizationEvent({ organizationId: orgId, actorUserId: user.id, action: "asset_metadata_update", resourceType: "file", resourceId: id, resourceName: (updated as any).name, details: { fields: Object.keys(body).filter((key) => (body as any)[key] !== undefined) } });

  return updated;
});
