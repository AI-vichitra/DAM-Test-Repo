import { getSharedWithMe } from "~~/server/utils/db";
import { requireFilePermission } from "~~/server/utils/permission";
import { assetShares, assetGroupMembers, collectionItems, files } from "~~/server/database/schema";
import { and, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { useDrizzle } from "~~/server/utils/drizzle";

export default defineEventHandler(async (event) => {
  // bucket is not required
  const user = await requireFilePermission(event, "canView");
  const queryString = getQuery(event);
  const orgId = (user as any).organizationId || "org_default";

  //@ts-ignore
  const legacy = await getSharedWithMe(user.id, queryString, orgId, (user as any).role || "");
  const now = new Date();
  const memberships = await useDrizzle().select({ groupId: assetGroupMembers.groupId }).from(assetGroupMembers).where(and(eq(assetGroupMembers.organizationId, orgId), eq(assetGroupMembers.userId, user.id)));
  const targetIds = [user.id, ...memberships.map((membership) => membership.groupId)];
  const grants: Array<{ id: string; role: string; sharedAt: Date; resourceId: string; resourceType: string }> = await useDrizzle().select({ id: assetShares.id, role: assetShares.role, sharedAt: assetShares.createdAt, resourceId: assetShares.resourceId, resourceType: assetShares.resourceType })
    .from(assetShares).where(and(eq(assetShares.organizationId, orgId), inArray(assetShares.targetUserId, targetIds), isNull(assetShares.revokedAt), or(isNull(assetShares.expiresAt), gt(assetShares.expiresAt, now))));
  const fileIds = grants.filter((grant) => grant.resourceType === "file").map((grant) => grant.resourceId);
  const folderIds = grants.filter((grant) => grant.resourceType === "folder").map((grant) => grant.resourceId);
  const collectionIds = grants.filter((grant) => grant.resourceType === "collection").map((grant) => grant.resourceId);
  const collectionFileGrants = new Map<string, { role: string; sharedAt: Date }>();
  if (collectionIds.length) {
    const collectionRows: Array<{ fileId: string; collectionId: string }> = await useDrizzle().select({ fileId: collectionItems.fileId, collectionId: collectionItems.collectionId }).from(collectionItems).where(inArray(collectionItems.collectionId, collectionIds));
    for (const grant of grants.filter((item) => item.resourceType === "collection")) {
      for (const row of collectionRows.filter((item: { collectionId: string }) => item.collectionId === grant.resourceId)) {
        fileIds.push(row.fileId);
        collectionFileGrants.set(row.fileId, { role: grant.role, sharedAt: grant.sharedAt });
      }
    }
  }
  const uniqueIds = [...new Set([...fileIds, ...folderIds])];
  const grantedFiles: any[] = uniqueIds.length ? await useDrizzle().select().from(files).where(and(eq(files.organizationId, orgId), isNull(files.deletedAt), inArray(files.id, uniqueIds))) : [];
  const enrichedFiles = grantedFiles.map((file: any) => {
    const grant = grants.find((item) => item.resourceType === "file" && item.resourceId === file.id);
    const folderGrant = grants.find((item) => item.resourceType === "folder" && item.resourceId === file.id);
    const collectionGrant = collectionFileGrants.get(file.id);
    return { ...file, role: grant?.role || folderGrant?.role || collectionGrant?.role || "view", sharedAt: grant?.sharedAt || folderGrant?.sharedAt || collectionGrant?.sharedAt || null };
  });
  const data = [...legacy.data, ...enrichedFiles].filter((item: any, index: number, all: any[]) => all.findIndex((candidate: any) => candidate.id === item.id) === index);
  return { ...legacy, data };
});
