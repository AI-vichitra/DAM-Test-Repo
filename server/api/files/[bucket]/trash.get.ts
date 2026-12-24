import { requireFilePermission } from "~~/server/utils/permission";
import { getTrashed } from "~~/server/utils/db";
import { purgeExpiredTrash } from "~~/server/utils/orgFileSettings";

export default defineEventHandler(async (event) => {
  const user = await requireFilePermission(event, "canView");

  // Apply the organization's trash retention (at most once an hour per org).
  const bucketName = getRouterParam(event, "bucket") || "org";
  await purgeExpiredTrash((user as any).organizationId || "org_default", bucketName).catch((error) => {
    console.error("[trash] retention purge failed", error);
  });
  //@ts-ignore
  return await getTrashed(event, user.id);
});
