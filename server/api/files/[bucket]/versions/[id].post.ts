import { and, eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import { ulid } from "ulidx";
import { fileVersions, files } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { requireFileDepartmentAccess, verifyBucket } from "~~/server/utils/permission";
import { copyBlob } from "~~/server/utils/blob";
import { localBlob } from "~~/server/utils/localBlob";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canUpload");
  const fileId = getRouterParam(event, "id")!;
  const organizationId = (user as any).organizationId || "org_default";
  await requireFileDepartmentAccess(user, fileId);
  const [file] = await useDrizzle().select().from(files).where(and(eq(files.id, fileId), eq(files.bucketName, bucket.name), eq(files.organizationId, organizationId))).limit(1);
  if (!file || file.type === "folder" || file.deletedAt) throw createError({ status: 404, message: "Active file not found." });
  const parts = await readMultipartFormData(event);
  const part = parts?.find((item) => item.name === "file" && item.filename);
  if (!part || !part.filename || !part.data.length) throw createError({ status: 400, message: "Choose a non-empty file to upload as a new version." });
  const note = String(parts?.find((item) => item.name === "note")?.data?.toString("utf8") || "").trim();
  if (note.length > 1000) throw createError({ status: 400, message: "Version notes must be 1,000 characters or fewer." });
  const storagePath = file.storagePath || file.path;
  if (!await localBlob().head(storagePath)) throw createError({ status: 409, message: "Version uploads are available only when this file is in Root local storage." });
  const nextVersion = (file.version || 1) + 1;
  const archivedPath = `.versions/${organizationId}/${file.id}/v${file.version || 1}-${ulid()}`;
  await copyBlob(storagePath, archivedPath);
  try {
    const now = new Date();
    await useDrizzle().insert(fileVersions).values({ id: ulid(), organizationId, fileId, version: file.version || 1, storagePath: archivedPath, size: file.size, contentType: file.contentType, fileName: file.name, md5: file.md5, note, createdBy: user.id, createdAt: now });
    await localBlob().put(storagePath, part.data);
    const [updated] = await useDrizzle().update(files).set({ size: part.data.length, contentType: part.type || "application/octet-stream", md5: createHash("md5").update(part.data).digest("hex"), version: nextVersion, updatedAt: now }).where(and(eq(files.id, fileId), eq(files.organizationId, organizationId))).returning();
    await logOrganizationEvent({ organizationId, actorUserId: user.id, action: "asset_version_upload", resourceType: "file", resourceId: fileId, resourceName: file.name, details: { version: nextVersion, note } });
    return updated;
  } catch (error) {
    // Preserve the archive if metadata update fails; the prior revision is safer
    // retained than removed after an uncertain storage write.
    throw error;
  }
});
