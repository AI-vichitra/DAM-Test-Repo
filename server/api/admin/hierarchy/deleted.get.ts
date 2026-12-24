import { requireMinRole } from "~~/server/utils/permission";
import { listStructureDeletions } from "~~/server/utils/structureDeletion";

/** Recently deleted structure levels that can still be restored. */
export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  return listStructureDeletions((user as any).organizationId || "org_default");
});
