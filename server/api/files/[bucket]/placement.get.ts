import { verifyBucket } from "~~/server/utils/permission";
import { ensureHierarchyWorkspace, getFolderPlacement } from "~~/server/utils/hierarchyWorkspace";

/** Where a folder sits in the DAM structure, and whether files/folders can be added there. */
export default defineEventHandler(async (event) => {
  const { user } = await verifyBucket(event, "canView");
  const organizationId = (user as any).organizationId || "org_default";
  const folderId = String(getQuery(event).folderId || "root");
  if (folderId === "root") await ensureHierarchyWorkspace(user, organizationId);
  return getFolderPlacement(user, organizationId, folderId);
});
