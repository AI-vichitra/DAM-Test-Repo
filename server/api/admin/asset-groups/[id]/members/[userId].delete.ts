import { and, eq } from "drizzle-orm";
import { assetGroupMembers } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { requireMinRole } from "~~/server/utils/permission";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const orgId = (user as any).organizationId || "org_default";
  const groupId = getRouterParam(event, "id")!;
  const userId = getRouterParam(event, "userId")!;
  await useDrizzle().delete(assetGroupMembers).where(and(eq(assetGroupMembers.organizationId, orgId), eq(assetGroupMembers.groupId, groupId), eq(assetGroupMembers.userId, userId)));
  return { removed: true };
});
