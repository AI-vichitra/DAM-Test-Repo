import { ensureFile, copyItem } from "~~/server/utils/db";
import { verifyBucket, requireFileDepartmentAccess } from "~~/server/utils/permission";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";
import { assertNotStructureFolders, requireStructuredDestination } from "~~/server/utils/hierarchyWorkspace";
import { checkHierarchyFileName, nomenclatureWarningError } from "~~/server/utils/hierarchyNaming";

export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canUpload");
  const body = await readBody<{ file: { id: string }; name: string }>(event);

  if (!body.file?.id || !body.name) {
    throw createError({ status: 400, message: "File ID and new filename are required." });
  }

  const orgId = (user as any).organizationId || "org_default";
  await ensureFile(bucket.name, body.file.id, orgId);
  await requireFileDepartmentAccess(user, body.file.id);
  // A copy lands next to its source, which must be inside a dataset.
  const source = await ensureFile(bucket.name, body.file.id, orgId);
  await assertNotStructureFolders(user, orgId, [body.file.id], "move");
  await requireStructuredDestination(user, orgId, (source as any)?.parentId || "root", "copy");
  // Inside a data set with an enforced rule, the copy's name must follow it too.
  const naming = await checkHierarchyFileName(orgId, (source as any)?.parentId, String(body.name).trim(), (source as any)?.hierarchyDatasetId);
  if (naming.applies && !naming.valid) throw nomenclatureWarningError(String(body.name).trim(), naming);
  // @ts-ignore
  const copied = await copyItem(bucket.name, body.file.id, body.name, user.id, orgId);
  const created = Array.isArray(copied) ? copied[0] : copied;
  await logOrganizationEvent({ organizationId: orgId, actorUserId: user.id, action: "asset_copy", resourceType: "file", resourceId: (created as any)?.id || body.file.id, resourceName: body.name, details: { sourceId: body.file.id } });
  return copied;
});
