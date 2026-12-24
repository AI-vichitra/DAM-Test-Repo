import { requireMinRole } from "~~/server/utils/permission";
import { deleteStructureNode } from "~~/server/utils/structureDeletion";

/**
 * Deletes a structure level with everything below it. When it holds files,
 * the body must carry the typed name and the emailed code
 * ({ confirmName, challengeId, code }). Files go to Trash and the level can be
 * restored from Recently deleted.
 */
export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const orgId = (user as any).organizationId || "org_default";
  const id = String(getRouterParam(event, "id") || "");
  const body = (await readBody<{ confirmName?: string; challengeId?: string; code?: string }>(event).catch(() => null)) || {};
  return deleteStructureNode(user, orgId, id, body);
});
