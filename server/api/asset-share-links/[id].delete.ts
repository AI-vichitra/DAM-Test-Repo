import { and, eq } from "drizzle-orm";
import { assetShareLinks } from "~~/server/database/schema";
import { verifyBucket } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

export default defineEventHandler(async (event) => {
  const { user } = await verifyBucket(event, "canShare");
  const [link] = await useDrizzle().select().from(assetShareLinks).where(and(eq(assetShareLinks.id, getRouterParam(event, "id")!), eq(assetShareLinks.organizationId, (user as any).organizationId || "org_default"))).limit(1);
  if (!link) throw createError({ status: 404, message: "Share link not found." });
  if (link.createdBy !== user.id && (user as any).role !== "admin") throw createError({ status: 403, message: "Only the link owner or administrator can revoke it." });
  await useDrizzle().update(assetShareLinks).set({ revokedAt: new Date() }).where(eq(assetShareLinks.id, link.id));
  await logOrganizationEvent({ organizationId: (user as any).organizationId || "org_default", actorUserId: user.id, action: "public_share_revoke", resourceType: link.resourceType, resourceId: link.resourceId, details: { linkId: link.id } });
  return { revoked: true };
});
