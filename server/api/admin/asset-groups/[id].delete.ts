import { and, eq } from "drizzle-orm";
import { assetGroups, assetGroupMembers, assetShares } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { requireMinRole } from "~~/server/utils/permission";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const orgId = (user as any).organizationId || "org_default";
  const id = getRouterParam(event, "id")!;
  const db = useDrizzle();
  const [group] = await db.select({ id: assetGroups.id }).from(assetGroups).where(and(eq(assetGroups.id, id), eq(assetGroups.organizationId, orgId))).limit(1);
  if (!group) throw createError({ status: 404, message: "Sharing group not found." });
  await db.delete(assetShares).where(and(eq(assetShares.organizationId, orgId), eq(assetShares.targetType, "group"), eq(assetShares.targetUserId, id)));
  await db.delete(assetGroupMembers).where(and(eq(assetGroupMembers.organizationId, orgId), eq(assetGroupMembers.groupId, id)));
  await db.delete(assetGroups).where(and(eq(assetGroups.id, id), eq(assetGroups.organizationId, orgId)));
  return { deleted: true };
});
