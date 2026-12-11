import { ensureFile, restoreFiles } from "~~/server/utils/db";
import { requireFileDepartmentAccess, verifyBucket } from "~~/server/utils/permission";

export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canDelete");
  const orgId = (user as any).organizationId || "org_default";
  const ids = await readBody<string[]>(event);

  if (!Array.isArray(ids) || ids.length === 0) {
    throw createError({ status: 400, message: "Select at least one item to restore." });
  }
  for (const id of ids) {
    await ensureFile(bucket.name, String(id), orgId);
    await requireFileDepartmentAccess(user, String(id));
  }

  return await restoreFiles(bucket.name, ids, orgId);
});
