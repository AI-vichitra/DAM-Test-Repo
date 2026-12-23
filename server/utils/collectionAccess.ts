import { and, eq, inArray, isNull, or, gt } from "drizzle-orm";
import { assetCollections, assetGroupMembers, assetShares } from "~~/server/database/schema";
import { useDrizzle } from "./drizzle";

export const getCollectionAccess = async (id: string, organizationId: string, userId: string) => {
  const db = useDrizzle();
  const [collection] = await db.select().from(assetCollections).where(and(eq(assetCollections.id, id), eq(assetCollections.organizationId, organizationId))).limit(1);
  if (!collection) return null;
  if (collection.ownerId === userId) return { collection, role: "owner" };
  const now = new Date();
  const memberships = await db.select({ groupId: assetGroupMembers.groupId }).from(assetGroupMembers).where(and(eq(assetGroupMembers.organizationId, organizationId), eq(assetGroupMembers.userId, userId)));
  const groupIds = memberships.map((membership) => membership.groupId);
  const [share] = await db.select().from(assetShares).where(and(
    eq(assetShares.organizationId, organizationId), eq(assetShares.resourceType, "collection"),
    eq(assetShares.resourceId, id), isNull(assetShares.revokedAt),
    or(
      and(eq(assetShares.targetType, "user"), eq(assetShares.targetUserId, userId)),
      ...(groupIds.length ? [and(eq(assetShares.targetType, "group"), inArray(assetShares.targetUserId, groupIds))] : []),
    ),
    or(isNull(assetShares.expiresAt), gt(assetShares.expiresAt, now)),
  )).limit(1);
  return share ? { collection, role: share.role } : null;
};
