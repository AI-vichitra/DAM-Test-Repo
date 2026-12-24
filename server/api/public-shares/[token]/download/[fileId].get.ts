import { createHash, timingSafeEqual } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { assetCollections, assetShareLinks, collectionItems, files, gdriveFolders } from "~~/server/database/schema";
import { localBlob } from "~~/server/utils/localBlob";
import { useDrizzle } from "~~/server/utils/drizzle";
import { getFilesRecursive } from "~~/server/utils/db";
import { logOrganizationEventThrottled } from "~~/server/utils/organizationAudit";
import { getGDriveAccessToken, getGDriveConnection, getGDriveItem, isGDriveDescendant } from "~~/server/utils/gdrive";

export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, "token")!; const fileId = getRouterParam(event, "fileId")!;
  const [link] = await useDrizzle().select().from(assetShareLinks).where(eq(assetShareLinks.token, token)).limit(1);
  if (!link || link.revokedAt || link.expiresAt <= new Date() || !link.allowDownload) throw createError({ status: 404, message: "Download link is unavailable." });
  if (link.passwordHash) {
    const expected = Buffer.from(link.passwordHash, "hex"); const actual = Buffer.from(createHash("sha256").update(String(getQuery(event).password || "")).digest("hex"), "hex");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw createError({ status: 401, message: "A valid share password is required." });
  }
  const [file] = await useDrizzle().select().from(files).where(and(eq(files.id, fileId), eq(files.organizationId, link.organizationId), isNull(files.deletedAt))).limit(1);
  if (!file && link.resourceType !== "folder") throw createError({ status: 404, message: "File not found." });
  if (link.resourceType === "folder" && (!file || file.bucketName.startsWith("gdrive"))) {
    const connections = await useDrizzle().select({ userId: gdriveFolders.userId, status: gdriveFolders.status }).from(gdriveFolders).where(eq(gdriveFolders.organizationId, link.organizationId));
    const connection = connections.find((item) => item.status === "approved" && item.userId === link.createdBy) || connections.find((item) => item.status === "approved");
    if (!connection) throw createError({ status: 503, message: "Google Drive is not connected for this organization." });
    const accessToken = await getGDriveAccessToken(connection.userId);
    const rootDriveId = file?.storagePath || link.resourceId;
    if (!await isGDriveDescendant(accessToken, fileId, rootDriveId)) throw createError({ status: 404, message: "File is not part of this folder share." });
    const driveFile = await getGDriveItem(accessToken, fileId);
    if (driveFile.mimeType === "application/vnd.google-apps.folder") throw createError({ status: 400, message: "Folders cannot be downloaded as a single file." });
    await useDrizzle().update(assetShareLinks).set({ downloadCount: sql`${assetShareLinks.downloadCount} + 1` }).where(eq(assetShareLinks.id, link.id));
    await logOrganizationEventThrottled({ organizationId: link.organizationId, actorUserId: null, action: "external_download", resourceType: link.resourceType, resourceId: link.resourceId, resourceName: fileId, details: { shareLinkId: link.id, fileId } }, 60 * 1000);
    const exportTypes: Record<string, { mime: string; extension: string }> = {
      "application/vnd.google-apps.document": { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", extension: ".docx" },
      "application/vnd.google-apps.spreadsheet": { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", extension: ".xlsx" },
      "application/vnd.google-apps.presentation": { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", extension: ".pptx" },
    };
    const exportType = exportTypes[driveFile.mimeType];
    const url = exportType ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=${encodeURIComponent(exportType.mime)}` : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
    const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(30000) });
    if (!response.ok || !response.body) throw createError({ status: 502, message: "Google Drive could not deliver the shared file." });
    const fileName = exportType && !driveFile.name.toLowerCase().endsWith(exportType.extension) ? `${driveFile.name}${exportType.extension}` : driveFile.name;
    setHeader(event, "Content-Type", exportType?.mime || driveFile.mimeType || "application/octet-stream");
    setHeader(event, "Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    return sendStream(event, response.body as any);
  }
  if (!file) throw createError({ status: 404, message: "File not found." });
  if (link.resourceType === "file" && link.resourceId !== fileId) throw createError({ status: 404, message: "File is not part of this share." });
  if (link.resourceType === "collection") {
    const [collection] = await useDrizzle().select({ id: assetCollections.id }).from(assetCollections).where(and(eq(assetCollections.id, link.resourceId), eq(assetCollections.organizationId, link.organizationId))).limit(1);
    const [item] = collection ? await useDrizzle().select({ id: collectionItems.id }).from(collectionItems).where(and(eq(collectionItems.collectionId, collection.id), eq(collectionItems.fileId, fileId))).limit(1) : [];
    if (!item) throw createError({ status: 404, message: "File is not part of this collection share." });
  }
  if (link.resourceType === "folder") {
    const [folder] = await useDrizzle().select({ id: files.id, bucketName: files.bucketName, type: files.type }).from(files).where(and(eq(files.id, link.resourceId), eq(files.organizationId, link.organizationId), isNull(files.deletedAt))).limit(1);
    if (!folder || folder.type !== "folder") throw createError({ status: 404, message: "Shared folder is unavailable." });
    const descendants = await getFilesRecursive(folder.bucketName, [folder.id], link.organizationId);
    if (!descendants.includes(fileId) || file.type === "folder") throw createError({ status: 404, message: "File is not part of this folder share." });
  }
  await useDrizzle().update(assetShareLinks).set({ downloadCount: sql`${assetShareLinks.downloadCount} + 1` }).where(eq(assetShareLinks.id, link.id));
    await logOrganizationEventThrottled({ organizationId: link.organizationId, actorUserId: null, action: "external_download", resourceType: link.resourceType, resourceId: link.resourceId, resourceName: fileId, details: { shareLinkId: link.id, fileId } }, 60 * 1000);
  const storagePath = file.storagePath || file.path;
  if (!await localBlob().head(storagePath)) {
    if (!String(file.bucketName).startsWith("gdrive")) throw createError({ status: 404, message: "Shared file is missing from storage." });
    const connection = await getGDriveConnection(link.createdBy);
    if (!connection || connection.status !== "approved") throw createError({ status: 503, message: "The Google Drive connection for this share is unavailable." });
    const tokenForDrive = await getGDriveAccessToken(connection.userId || link.createdBy);
    const driveId = file.storagePath || file.id;
    const metadata = await $fetch<{ name: string; mimeType: string }>(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveId)}`, { headers: { Authorization: `Bearer ${tokenForDrive}` }, query: { fields: "name,mimeType" } });
    const exportTypes: Record<string, { mime: string; extension: string }> = {
      "application/vnd.google-apps.document": { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", extension: ".docx" },
      "application/vnd.google-apps.spreadsheet": { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", extension: ".xlsx" },
      "application/vnd.google-apps.presentation": { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", extension: ".pptx" },
    };
    if (metadata.mimeType === "application/vnd.google-apps.folder") throw createError({ status: 400, message: "Folders cannot be downloaded as a single file." });
    const exportType = exportTypes[metadata.mimeType];
    const url = exportType ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveId)}/export?mimeType=${encodeURIComponent(exportType.mime)}` : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveId)}?alt=media`;
    const response = await fetch(url, { headers: { Authorization: `Bearer ${tokenForDrive}` }, signal: AbortSignal.timeout(30000) });
    if (!response.ok || !response.body) throw createError({ status: 502, message: "Google Drive could not deliver the shared file." });
    const fileName = exportType && !metadata.name.toLowerCase().endsWith(exportType.extension) ? `${metadata.name}${exportType.extension}` : metadata.name;
    setHeader(event, "Content-Type", exportType?.mime || metadata.mimeType || file.contentType);
    setHeader(event, "Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    return sendStream(event, response.body as any);
  }
  setHeader(event, "Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`);
  return localBlob().serve(event, storagePath);
});
