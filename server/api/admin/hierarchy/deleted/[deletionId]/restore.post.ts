import { requireMinRole } from "~~/server/utils/permission";
import { restoreStructureDeletion } from "~~/server/utils/structureDeletion";

/** Restores a deleted structure level with its folders and files. */
export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const orgId = (user as any).organizationId || "org_default";
  return restoreStructureDeletion(user, orgId, String(getRouterParam(event, "deletionId") || ""));
});
