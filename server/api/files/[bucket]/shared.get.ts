import { getSharedWithMe } from "~~/server/utils/db";
import { requireFilePermission } from "~~/server/utils/permission";

export default defineEventHandler(async (event) => {
  // bucket is not required
  const user = await requireFilePermission(event, "canView");
  const queryString = getQuery(event);
  const orgId = (user as any).organizationId || "org_default";

  //@ts-ignore
  return await getSharedWithMe(user.id, queryString, orgId, (user as any).role || "");
});
