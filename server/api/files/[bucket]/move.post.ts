import { ensureFile, moveItem, getFolder } from "~~/server/utils/db";
import { verifyBucket, requireFileDepartmentAccess } from "~~/server/utils/permission";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canRename");
  const body = await readBody<{ file: { id: string }; parentId: string }>(event);

  if (!body.file?.id || !body.parentId) {
    throw createError({ status: 400, message: "File ID and destination folder ID are required." });
  }

  if (body.file.id === body.parentId) {
    throw createError({ status: 400, message: "Cannot move an item into itself." });
  }

  const orgId = (user as any).organizationId || "org_default";
  await ensureFile(bucket.name, body.file.id, orgId);
  await requireFileDepartmentAccess(user, body.file.id);
  if (body.parentId !== "root" && !body.parentId.startsWith("dept_")) {
    await ensureFile(bucket.name, body.parentId, orgId);
    await requireFileDepartmentAccess(user, body.parentId);
  } else if (body.parentId.startsWith("dept_")) {
    await requireFileDepartmentAccess(user, body.parentId);
  }
  // Perform the move
  const result = await moveItem(bucket.name, body.file.id, body.parentId, orgId);
  await logOrganizationEvent({ organizationId: orgId, actorUserId: user.id, action: "asset_move", resourceType: "asset", resourceId: body.file.id, details: { destinationFolderId: body.parentId } });
  return result;
});
