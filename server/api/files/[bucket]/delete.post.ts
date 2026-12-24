import { deleteFiles, ensureFile } from "~~/server/utils/db";
import { requireFileDepartmentAccess, verifyBucket } from "~~/server/utils/permission";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";
import { assertNotStructureFolders, requireStructuredDestination } from "~~/server/utils/hierarchyWorkspace";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { files as filesTable } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { assertNotInStructureDeletion } from "~~/server/utils/structureDeletion";

export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canDelete");
  const orgId = (user as any).organizationId || "org_default";
  const files = await readBody(event);
  if (!Array.isArray(files)) throw createError({ status: 400, message: "Invalid file selection." });
  for (const fileId of files) {
    await ensureFile(bucket.name, String(fileId), orgId);
    await requireFileDepartmentAccess(user, String(fileId));
  }
  await assertNotStructureFolders(user, orgId, files.map(String), "delete");
  // Items already in Trash are deleted permanently by deleteFiles.
  const alreadyTrashed = files.length ? await useDrizzle().select({ id: filesTable.id }).from(filesTable).where(and(
    eq(filesTable.organizationId, orgId), inArray(filesTable.id, files.map(String)), isNotNull(filesTable.deletedAt),
  )) : [];
  const purgedIds = new Set(alreadyTrashed.map((row: { id: string }) => row.id));
  // Erasing from Trash: items deleted with a structure level go with it.
  await assertNotInStructureDeletion(orgId, bucket.name, [...purgedIds], "erase");
  const selectedNames = files.length ? await useDrizzle().select({ id: filesTable.id, name: filesTable.name }).from(filesTable).where(and(
    eq(filesTable.organizationId, orgId), inArray(filesTable.id, files.map(String)),
  )) : [];
  const nameOf = new Map(selectedNames.map((row: { id: string; name: string }) => [row.id, row.name]));
  const namesFor = (ids: string[]) => ids.slice(0, 10).map((id) => nameOf.get(id)).filter(Boolean);
  const response = await deleteFiles(bucket.name, files, orgId);
  if (response.success) {
    const trashedIds = files.map(String).filter((id) => !purgedIds.has(id));
    if (trashedIds.length) await logOrganizationEvent({ organizationId: orgId, actorUserId: user.id, action: "asset_trash", resourceType: "asset", details: { fileIds: trashedIds, names: namesFor(trashedIds) } });
    if (purgedIds.size) await logOrganizationEvent({ organizationId: orgId, actorUserId: user.id, action: "asset_purge", resourceType: "asset", details: { fileIds: [...purgedIds], names: namesFor([...purgedIds]) } });
    return {
      status: "success",
    };
  }
});
