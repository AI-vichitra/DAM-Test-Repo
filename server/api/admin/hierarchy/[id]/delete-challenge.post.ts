import { requireMinRole } from "~~/server/utils/permission";
import { createStructureDeleteChallenge } from "~~/server/utils/structureDeletion";

/** Checks the typed name and emails a one-time code to the signed-in admin. */
export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const orgId = (user as any).organizationId || "org_default";
  const body = (await readBody<{ confirmName?: string }>(event).catch(() => null)) || {};
  return createStructureDeleteChallenge(user, orgId, String(getRouterParam(event, "id") || ""), body.confirmName);
});
