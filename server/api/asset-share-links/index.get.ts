import { and, eq, gt, isNull, or } from "drizzle-orm";
import { assetShareLinks } from "~~/server/database/schema";
import { verifyBucket } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";

export default defineEventHandler(async (event) => {
  const { user } = await verifyBucket(event, "canView");
  return useDrizzle().select().from(assetShareLinks).where(and(eq(assetShareLinks.organizationId, (user as any).organizationId || "org_default"), eq(assetShareLinks.createdBy, user.id), isNull(assetShareLinks.revokedAt), gt(assetShareLinks.expiresAt, new Date())));
});
