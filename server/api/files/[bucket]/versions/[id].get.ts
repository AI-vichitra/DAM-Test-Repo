import { and, asc, eq } from "drizzle-orm";
import { fileVersions, files } from "~~/server/database/schema";
import { requireFileViewAccess, verifyBucket } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";

export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canView");
  const fileId = getRouterParam(event, "id")!;
  const organizationId = (user as any).organizationId || "org_default";
  const [file] = await useDrizzle().select().from(files).where(and(eq(files.id, fileId), eq(files.bucketName, bucket.name), eq(files.organizationId, organizationId))).limit(1);
  if (!file || file.type === "folder") throw createError({ status: 404, message: "File not found." });
  await requireFileViewAccess(user, fileId);
  const versions: any[] = await useDrizzle().select().from(fileVersions).where(and(eq(fileVersions.fileId, fileId), eq(fileVersions.organizationId, organizationId))).orderBy(asc(fileVersions.version));
  return [{ id: `current:${file.id}`, version: file.version || 1, fileName: file.name, size: file.size, contentType: file.contentType, md5: file.md5, createdAt: file.updatedAt, current: true }, ...versions.map((version) => ({ ...version, current: false }))].sort((a, b) => b.version - a.version);
});
