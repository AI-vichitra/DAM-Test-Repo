import { requireMinRole, verifyBucket } from "~~/server/utils/permission";
import { purgeExpiredTrash } from "~~/server/utils/orgFileSettings";

/** Admin: permanently delete Trash items older than the retention period now. */
export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const { bucket } = await verifyBucket(event, "canDelete");
  return purgeExpiredTrash((user as any).organizationId || "org_default", bucket.name, { force: true, actorUserId: user.id });
});
