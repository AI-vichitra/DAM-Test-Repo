import { getFolder, getItemById, moveItem, renameItem } from "~~/server/utils/db";
import { requireFileDepartmentAccess, verifyBucket } from "~~/server/utils/permission";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";
import { takeMoveUndo } from "~~/server/utils/moveNaming";

/** Puts a just-moved item back where it was, with the exact names it had. */
export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canRename");
  const orgId = (user as any).organizationId || "org_default";
  const { token } = await readBody<{ token?: string }>(event);
  const entry = token ? takeMoveUndo(String(token), user.id, orgId) : null;
  if (!entry || entry.bucket !== bucket.name) throw createError({ status: 410, message: "This move can no longer be undone." });

  const item = (await getItemById(entry.itemId, orgId)) || (await getFolder(entry.itemId, orgId));
  if (!item || item.deletedAt) throw createError({ status: 404, message: "The moved item no longer exists." });
  await requireFileDepartmentAccess(user, item.id);
  if (entry.fromParentId !== "root" && !entry.fromParentId.startsWith("dept_")) await requireFileDepartmentAccess(user, entry.fromParentId);

  const own = entry.renames.find((rename) => rename.id === item.id);
  await moveItem(bucket.name, item.id, entry.fromParentId, orgId, { newName: own?.oldName });
  for (const rename of entry.renames) {
    if (rename.id !== item.id) await renameItem(bucket.name, rename.id, rename.oldName, orgId);
  }
  await logOrganizationEvent({
    organizationId: orgId, actorUserId: user.id, action: "asset_move", resourceType: item.type === "folder" ? "folder" : "asset", resourceId: item.id, resourceName: own?.oldName || item.name,
    details: { destinationFolderId: entry.fromParentId, fromFolderId: item.parentId, undo: true, renamedCount: entry.renames.length },
  });
  return { success: true, name: own?.oldName || item.name };
});
