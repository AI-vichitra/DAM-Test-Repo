import { deleteFiles, ensureFile } from "~~/server/utils/db";
import { requireFileDepartmentAccess, verifyBucket } from "~~/server/utils/permission";

export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canDelete");
  const orgId = (user as any).organizationId || "org_default";
  const files = await readBody(event);
  if (!Array.isArray(files)) throw createError({ status: 400, message: "Invalid file selection." });
  for (const fileId of files) {
    await ensureFile(bucket.name, String(fileId), orgId);
    await requireFileDepartmentAccess(user, String(fileId));
  }
  const response = await deleteFiles(bucket.name, files, orgId);
  if (response.success) {
    return {
      status: "success",
    };
  }
});
