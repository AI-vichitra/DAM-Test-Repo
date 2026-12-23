import { and, eq, inArray, isNull, or, gt } from "drizzle-orm";
import { assetShares, assetCollections, assetGroupMembers, assetGroups, files, users } from "~~/server/database/schema";
import { verifyBucket } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";

export default defineEventHandler(async (event) => {
  const { user } = await verifyBucket(event, "canView");
  const organizationId = (user as any).organizationId || "org_default";
  const db = useDrizzle();
  const now = new Date();
  const memberships = await db.select({ groupId: assetGroupMembers.groupId }).from(assetGroupMembers).where(and(eq(assetGroupMembers.organizationId, organizationId), eq(assetGroupMembers.userId, user.id)));
  const groupIds = memberships.map((membership) => membership.groupId);
  const incoming = await db.select().from(assetShares).where(and(eq(assetShares.organizationId, organizationId), isNull(assetShares.revokedAt), or(isNull(assetShares.expiresAt), gt(assetShares.expiresAt, now)), or(
    and(eq(assetShares.targetType, "user"), eq(assetShares.targetUserId, user.id)),
    ...(groupIds.length ? [and(eq(assetShares.targetType, "group"), inArray(assetShares.targetUserId, groupIds))] : []),
  )));
  const outgoing = await db.select().from(assetShares).where(and(eq(assetShares.organizationId, organizationId), eq(assetShares.createdBy, user.id), isNull(assetShares.revokedAt)));
  const enrich = async (share: typeof incoming[number]) => {
    const [resource] = share.resourceType === "collection"
      ? await db.select({ id: assetCollections.id, name: assetCollections.name }).from(assetCollections).where(and(eq(assetCollections.id, share.resourceId), eq(assetCollections.organizationId, organizationId))).limit(1)
      : await db.select({ id: files.id, name: files.name }).from(files).where(and(eq(files.id, share.resourceId), eq(files.organizationId, organizationId))).limit(1);
    const recipient = share.targetType === "group"
      ? (await db.select({ name: assetGroups.name }).from(assetGroups).where(eq(assetGroups.id, share.targetUserId)).limit(1))[0]
      : (await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, share.targetUserId)).limit(1))[0];
    return { ...share, resourceName: resource?.name || "Unavailable item", recipient: recipient?.name || (recipient as any)?.email || (share.targetType === "group" ? "Sharing group" : "Member") };
  };
  return { incoming: await Promise.all(incoming.map(enrich)), outgoing: await Promise.all(outgoing.map(enrich)) };
});
