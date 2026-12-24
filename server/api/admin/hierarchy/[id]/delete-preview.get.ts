import { requireMinRole } from "~~/server/utils/permission";
import { buildStructureDeletePreview } from "~~/server/utils/structureDeletion";

/** What deleting this structure level would remove, before anything happens. */
export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const orgId = (user as any).organizationId || "org_default";
  return buildStructureDeletePreview(user, orgId, String(getRouterParam(event, "id") || ""));
});
