import { requireMinRole } from "~~/server/utils/permission";
import { syncHierarchyWorkspace } from "~~/server/utils/hierarchyWorkspace";

/** Admin: create any missing structure folders (and datasets for containers that have none). */
export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  return syncHierarchyWorkspace(user, (user as any).organizationId || "org_default");
});
