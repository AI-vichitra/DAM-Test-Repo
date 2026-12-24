import { getApprovedUser } from "~~/server/utils/permission";
import { getOrgFileSettings } from "~~/server/utils/orgFileSettings";

/** Trash retention and maximum upload size for the signed-in user's organization. */
export default defineEventHandler(async (event) => {
  const user = await getApprovedUser(event);
  return getOrgFileSettings((user as any).organizationId || "org_default");
});
