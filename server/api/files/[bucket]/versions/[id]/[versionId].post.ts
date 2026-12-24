import { and, eq } from "drizzle-orm";
import { fileVersions, files } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { requireFileDepartmentAccess, verifyBucket } from "~~/server/utils/permission";
import { restoreFileVersion } from "~~/server/utils/fileVersions";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canUpload");
  const fileId = getRouterParam(event, "id")!;
  const versionId = getRouterParam(event, "versionId")!;
  const organizationId = (user as any).organizationId || "org_default";
  await requireFileDepartmentAccess(user, fileId);
  const db = useDrizzle();
  const [file] = await db.select().from(files).where(and(eq(files.id, fileId), eq(files.bucketName, bucket.name), eq(files.organizationId, organizationId))).limit(1);
  const [version] = await db.select().from(fileVersions).where(and(eq(fileVersions.id, versionId), eq(fileVersions.fileId, fileId), eq(fileVersions.organizationId, organizationId))).limit(1);
  if (!file || !version || file.deletedAt) throw createError({ status: 404, message: "File version not found." });
  const restored = await restoreFileVersion({ file, version, organizationId, actorId: user.id });
  const nextVersion = restored.version;
  const updated = restored.file;
  await logOrganizationEvent({ organizationId, actorUserId: user.id, action: "asset_version_restore", resourceType: "file", resourceId: fileId, resourceName: file.name, details: { restoredVersion: version.version, resultingVersion: nextVersion } });
  return { file: updated, version: nextVersion };
});
