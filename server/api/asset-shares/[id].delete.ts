import { and, eq } from "drizzle-orm";
import { assetShares } from "~~/server/database/schema";
import { verifyBucket } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

export default defineEventHandler(async (event) => {
  const { user } = await verifyBucket(event, "canShare");
  const organizationId = (user as any).organizationId || "org_default";
  const [share] = await useDrizzle().select().from(assetShares).where(and(eq(assetShares.id, getRouterParam(event, "id")!), eq(assetShares.organizationId, organizationId))).limit(1);
  if (!share) throw createError({ status: 404, message: "Share not found." });
  if (share.createdBy !== user.id && (user as any).role !== "admin") throw createError({ status: 403, message: "Only the share owner or an administrator can revoke it." });
  await useDrizzle().update(assetShares).set({ revokedAt: new Date() }).where(eq(assetShares.id, share.id));
  await logOrganizationEvent({ organizationId, actorUserId: user.id, action: "asset_share_revoke", resourceType: share.resourceType, resourceId: share.resourceId, details: { shareId: share.id, targetType: share.targetType, targetId: share.targetUserId } });
  return { revoked: true };
});
