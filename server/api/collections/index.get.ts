import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { assetCollections, assetGroupMembers, assetShares, collectionItems, files } from "~~/server/database/schema";
import { verifyBucket } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";

export default defineEventHandler(async (event) => {
  const { user } = await verifyBucket(event, "canView");
  const organizationId = (user as any).organizationId || "org_default";
  const db = useDrizzle();
  const rows: any[] = await db.select().from(assetCollections).where(eq(assetCollections.organizationId, organizationId));
  const now = new Date();
  const memberships = await db.select({ groupId: assetGroupMembers.groupId }).from(assetGroupMembers).where(and(
    eq(assetGroupMembers.organizationId, organizationId), eq(assetGroupMembers.userId, user.id),
  ));
  const groupIds = memberships.map((membership) => membership.groupId);
  const shares: any[] = await db.select().from(assetShares).where(and(
    eq(assetShares.organizationId, organizationId), eq(assetShares.resourceType, "collection"),
    isNull(assetShares.revokedAt),
    or(
      and(eq(assetShares.targetType, "user"), eq(assetShares.targetUserId, user.id)),
      ...(groupIds.length ? [and(eq(assetShares.targetType, "group"), inArray(assetShares.targetUserId, groupIds))] : []),
    ),
  ));
  const effective = rows.flatMap((collection) => {
    const share = shares.find((item) => item.resourceId === collection.id && (!item.expiresAt || item.expiresAt > now));
    if (collection.ownerId !== user.id && !share) return [];
    return [{ id: collection.id, name: collection.name, companyId: collection.companyId, createdAt: collection.createdAt, updatedAt: collection.updatedAt, access: collection.ownerId === user.id ? "owner" : share?.role || "view", itemCount: 0 }];
  });
  for (const collection of effective) collection.itemCount = (await db.select({ count: sql<number>`count(*)` }).from(collectionItems).where(eq(collectionItems.collectionId, collection.id)))[0]?.count || 0;
  return effective;
});
