import { and, eq } from "drizzle-orm";
import { assetCollections, assetShares, assetShareLinks, collectionItems } from "~~/server/database/schema";
import { verifyBucket } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

export default defineEventHandler(async (event) => {
  const { user } = await verifyBucket(event, "canView");
  const id = getRouterParam(event, "id")!;
  const conditions = and(eq(assetCollections.id, id), eq(assetCollections.organizationId, (user as any).organizationId || "org_default"), eq(assetCollections.ownerId, user.id));
  const [found] = await useDrizzle().select({ id: assetCollections.id, name: assetCollections.name }).from(assetCollections).where(conditions).limit(1);
  if (!found) throw createError({ status: 404, message: "Collection not found." });
  await logOrganizationEvent({ organizationId: (user as any).organizationId || "org_default", actorUserId: user.id, action: "collection_delete", resourceType: "collection", resourceId: id, resourceName: found.name });
  await useDrizzle().delete(collectionItems).where(eq(collectionItems.collectionId, id));
  await useDrizzle().delete(assetShares).where(and(eq(assetShares.resourceType, "collection"), eq(assetShares.resourceId, id), eq(assetShares.organizationId, (user as any).organizationId || "org_default")));
  await useDrizzle().delete(assetShareLinks).where(and(eq(assetShareLinks.resourceType, "collection"), eq(assetShareLinks.resourceId, id), eq(assetShareLinks.organizationId, (user as any).organizationId || "org_default")));
  await useDrizzle().delete(assetCollections).where(conditions);
  return { deleted: true };
});
