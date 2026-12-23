import { eq } from "drizzle-orm";
import { assetGroups } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { verifyBucket } from "~~/server/utils/permission";

export default defineEventHandler(async (event) => {
  const { user } = await verifyBucket(event, "canShare");
  return useDrizzle().select({ id: assetGroups.id, name: assetGroups.name, description: assetGroups.description })
    .from(assetGroups).where(eq(assetGroups.organizationId, (user as any).organizationId || "org_default")).orderBy(assetGroups.name);
});
