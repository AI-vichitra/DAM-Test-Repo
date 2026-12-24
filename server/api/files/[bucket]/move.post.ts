import { ensureFile, moveItem, getFolder, getItemById, getFile, renameItem } from "~~/server/utils/db";
import { verifyBucket, requireFileDepartmentAccess } from "~~/server/utils/permission";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";
import { assertNotStructureFolders, requireStructuredDestination } from "~~/server/utils/hierarchyWorkspace";
import { planMoveRenames, rememberMoveForUndo } from "~~/server/utils/moveNaming";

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
  // DAM structure: structure folders move in Structure; items land in a dataset.
  await assertNotStructureFolders(user, orgId, [body.file.id], "move");
  await requireStructuredDestination(user, orgId, body.parentId, "move");

  const item = (await getItemById(body.file.id, orgId)) || (await getFolder(body.file.id, orgId));
  if (!item) throw createError({ status: 404, message: "Item not found." });
  const fromParentId = item.parentId || "root";
  if (fromParentId === body.parentId) throw createError({ status: 400, message: "The item is already in this folder." });

  // Files follow the naming rule of the data set they land in.
  const renames = await planMoveRenames(orgId, bucket.name, item as any, body.parentId);
  const own = renames.find((rename) => rename.id === item.id);
  const finalName = own?.newName || item.name;
  const destination = body.parentId === "root" || body.parentId.startsWith("dept_") ? null : await getFolder(body.parentId, orgId);
  if (destination) {
    const clash = await getFile(bucket.name, `${destination.path}/${finalName}`, undefined, orgId);
    if (clash && clash.id !== item.id) throw createError({ status: 409, message: `An item named “${finalName}” already exists in ${destination.name}.` });
  }

  const result = await moveItem(bucket.name, item.id, body.parentId, orgId, { newName: own?.newName });
  for (const rename of renames) {
    if (rename.id !== item.id) await renameItem(bucket.name, rename.id, rename.newName, orgId);
  }

  await logOrganizationEvent({
    organizationId: orgId, actorUserId: user.id, action: "asset_move", resourceType: item.type === "folder" ? "folder" : "asset", resourceId: item.id, resourceName: finalName,
    details: { destinationFolderId: body.parentId, fromFolderId: fromParentId, renamedCount: renames.length, renames: renames.slice(0, 50).map(({ oldName, newName }) => ({ oldName, newName })) },
  });
  const undoToken = rememberMoveForUndo({ userId: user.id, organizationId: orgId, bucket: bucket.name, itemId: item.id, fromParentId, renames: renames.map(({ id, oldName }) => ({ id, oldName })) });
  return { ...result, name: finalName, renamed: renames.length, undoToken };
});
