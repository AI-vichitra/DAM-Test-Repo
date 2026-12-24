import { and, eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import { files } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { requireFileDepartmentAccess, verifyBucket } from "~~/server/utils/permission";
import { addFileVersion } from "~~/server/utils/fileVersions";
import { assertUploadSizeAllowed } from "~~/server/utils/orgFileSettings";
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
  await assertUploadSizeAllowed(organizationId, part.data.length);
  const note = String(parts?.find((item) => item.name === "note")?.data?.toString("utf8") || "").trim();
  if (note.length > 1000) throw createError({ status: 400, message: "Version notes must be 1,000 characters or fewer." });
  const updated = await addFileVersion({
    file,
    organizationId,
    actorId: user.id,
    content: { buffer: part.data },
    size: part.data.length,
    md5: createHash("md5").update(part.data).digest("hex"),
    contentType: part.type || "application/octet-stream",
    note,
  });
  await logOrganizationEvent({ organizationId, actorUserId: user.id, action: "asset_version_upload", resourceType: "file", resourceId: fileId, resourceName: file.name, details: { version: updated.version, note } });
  return updated;
});
