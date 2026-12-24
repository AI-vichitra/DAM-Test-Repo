import { verifyBucket } from "~~/server/utils/permission";
import { getUploadDestinations } from "~~/server/utils/hierarchyWorkspace";

/** DAM_V2 "Destination" list: companies and projects with their datasets, pre-selected from the open folder. */
export default defineEventHandler(async (event) => {
  const { user } = await verifyBucket(event, "canView");
  const organizationId = (user as any).organizationId || "org_default";
  return getUploadDestinations(user, organizationId, String(getQuery(event).folderId || "root"));
});
