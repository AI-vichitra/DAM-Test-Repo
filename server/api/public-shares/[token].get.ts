import { logOrganizationEventThrottled } from "~~/server/utils/organizationAudit";
import { createHash, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { assetCollections, assetShareLinks, collectionItems, files, gdriveFolders } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { getFilesRecursive } from "~~/server/utils/db";
import { getGDriveAccessToken, listGDriveTree } from "~~/server/utils/gdrive";

async function getShareDriveToken(organizationId: string, createdBy: string | null) {
  const connections = await useDrizzle().select({ userId: gdriveFolders.userId, status: gdriveFolders.status }).from(gdriveFolders).where(eq(gdriveFolders.organizationId, organizationId));
  const connection = connections.find((item) => item.status === "approved" && item.userId === createdBy)
    || connections.find((item) => item.status === "approved");
  if (!connection) throw createError({ status: 503, message: "Google Drive is not connected for this organization." });
  return getGDriveAccessToken(connection.userId);
}

const verifyPassword = (expected: string | null, supplied: string) => {
  if (!expected) return true;
  const actual = createHash("sha256").update(supplied).digest("hex");
  const a = Buffer.from(expected, "hex"); const b = Buffer.from(actual, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
};

export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, "token")!;
  const [link] = await useDrizzle().select().from(assetShareLinks).where(eq(assetShareLinks.token, token)).limit(1);
  if (!link || link.revokedAt || link.expiresAt <= new Date()) throw createError({ status: 404, message: "This share link is unavailable or expired." });
  if (!verifyPassword(link.passwordHash, String(getQuery(event).password || ""))) throw createError({ status: 401, message: "A valid share password is required." });
  await useDrizzle().update(assetShareLinks).set({ viewCount: sql`${assetShareLinks.viewCount} + 1` }).where(eq(assetShareLinks.id, link.id));
  await logOrganizationEventThrottled({ organizationId: link.organizationId, actorUserId: null, action: "external_preview", resourceType: link.resourceType, resourceId: link.resourceId, details: { shareLinkId: link.id } }, 60 * 1000);
  if (link.resourceType === "file") {
    const [file] = await useDrizzle().select({ id: files.id, name: files.name, size: files.size, contentType: files.contentType }).from(files).where(and(eq(files.id, link.resourceId), eq(files.organizationId, link.organizationId), isNull(files.deletedAt))).limit(1);
    if (!file) throw createError({ status: 404, message: "Shared file is unavailable." });
    return { resourceType: "file", resource: file, allowDownload: link.allowDownload, expiresAt: link.expiresAt };
  }
  if (link.resourceType === "folder") {
    const [folder] = await useDrizzle().select({ id: files.id, name: files.name, type: files.type, bucketName: files.bucketName, storagePath: files.storagePath }).from(files).where(and(eq(files.id, link.resourceId), eq(files.organizationId, link.organizationId), isNull(files.deletedAt))).limit(1);
    if (folder?.bucketName.startsWith("gdrive") || !folder) {
      const accessToken = await getShareDriveToken(link.organizationId, link.createdBy);
      const driveFolderId = folder?.storagePath || link.resourceId;
      const driveItems = await listGDriveTree(accessToken, driveFolderId);
      const metadata = await $fetch<{ id: string; name: string; mimeType: string }>(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFolderId)}`, { headers: { Authorization: `Bearer ${accessToken}` }, query: { fields: "id,name,mimeType" } });
      if (metadata.mimeType !== "application/vnd.google-apps.folder") throw createError({ status: 404, message: "Shared folder is unavailable." });
      return { resourceType: "folder", resource: { id: metadata.id, name: metadata.name, type: "folder" }, items: driveItems.map((item) => ({ id: item.id, name: item.name, size: Number(item.size || 0), contentType: item.mimeType, type: item.mimeType === "application/vnd.google-apps.folder" ? "folder" : "file", downloadUrl: link.allowDownload && item.mimeType !== "application/vnd.google-apps.folder" ? `/api/public-shares/${token}/download/${encodeURIComponent(item.id)}${getQuery(event).password ? `?password=${encodeURIComponent(String(getQuery(event).password))}` : ""}` : null })), allowDownload: link.allowDownload, expiresAt: link.expiresAt };
    }
    if (folder.type !== "folder") throw createError({ status: 404, message: "Shared folder is unavailable." });
    const ids = await getFilesRecursive(folder.bucketName, [folder.id], link.organizationId);
    const items = ids.length ? await useDrizzle().select({ id: files.id, name: files.name, size: files.size, contentType: files.contentType, type: files.type }).from(files).where(and(inArray(files.id, ids), eq(files.organizationId, link.organizationId), isNull(files.deletedAt))) : [];
    return { resourceType: "folder", resource: folder, items: items.filter((item) => item.id !== folder.id).map((file) => ({ ...file, downloadUrl: link.allowDownload && file.type !== "folder" ? `/api/public-shares/${token}/download/${file.id}${getQuery(event).password ? `?password=${encodeURIComponent(String(getQuery(event).password))}` : ""}` : null })), allowDownload: link.allowDownload, expiresAt: link.expiresAt };
  }
  const [collection] = await useDrizzle().select({ id: assetCollections.id, name: assetCollections.name }).from(assetCollections).where(and(eq(assetCollections.id, link.resourceId), eq(assetCollections.organizationId, link.organizationId))).limit(1);
  if (!collection) throw createError({ status: 404, message: "Shared collection is unavailable." });
  const items: Array<{ id: string; name: string; size: number; contentType: string }> = await useDrizzle().select({ id: files.id, name: files.name, size: files.size, contentType: files.contentType }).from(collectionItems).innerJoin(files, eq(files.id, collectionItems.fileId)).where(and(eq(collectionItems.collectionId, collection.id), eq(files.organizationId, link.organizationId), isNull(files.deletedAt)));
  return { resourceType: "collection", resource: collection, items: items.map((file) => ({ ...file, downloadUrl: link.allowDownload ? `/api/public-shares/${token}/download/${file.id}${getQuery(event).password ? `?password=${encodeURIComponent(String(getQuery(event).password))}` : ""}` : null })), allowDownload: link.allowDownload, expiresAt: link.expiresAt };
});
