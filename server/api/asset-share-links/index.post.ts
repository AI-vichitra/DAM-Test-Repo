import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { ulid } from "ulidx";
import { assetCollections, assetShareLinks, files } from "~~/server/database/schema";
import { getCollectionAccess } from "~~/server/utils/collectionAccess";
import { requireFileDepartmentAccess, verifyBucket } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canShare");
  const body = await readBody<{ resourceType?: string; resourceId?: string; expiresAt?: string; password?: string; allowDownload?: boolean }>(event);
  if (!body.resourceType || !["file", "folder", "collection"].includes(body.resourceType) || !body.resourceId) throw createError({ status: 400, message: "Choose a file, folder, or collection." });
  const organizationId = (user as any).organizationId || "org_default";
  if (body.resourceType === "collection") {
    const access = await getCollectionAccess(body.resourceId, organizationId, user.id);
    if (!access || access.role !== "owner") throw createError({ status: 404, message: "Collection not found or not owned by you." });
  } else {
    const [file] = await useDrizzle().select({ id: files.id, type: files.type }).from(files).where(and(eq(files.id, body.resourceId), eq(files.bucketName, bucket.name), eq(files.organizationId, organizationId), isNull(files.deletedAt))).limit(1);
    if (!file) throw createError({ status: 404, message: "File not found." });
    if ((body.resourceType === "folder") !== (file.type === "folder")) throw createError({ status: 400, message: "Choose a resource matching the selected share type." });
    await requireFileDepartmentAccess(user, file.id);
  }
  const expiresAt = body.expiresAt ? new Date(body.expiresAt) : new Date(Date.now() + 7 * 86400000);
  if (!Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date()) throw createError({ status: 400, message: "Expiry must be a future date." });
  if (body.password && (body.password.length < 8 || body.password.length > 200)) throw createError({ status: 400, message: "Share-link passwords must be 8 to 200 characters." });
  const token = randomBytes(24).toString("base64url");
  const passwordHash = body.password ? createHash("sha256").update(body.password).digest("hex") : null;
  await useDrizzle().insert(assetShareLinks).values({ id: ulid(), organizationId, resourceType: body.resourceType, resourceId: body.resourceId, token, passwordHash, allowDownload: body.allowDownload !== false, expiresAt, createdBy: user.id, createdAt: new Date() });
  await logOrganizationEvent({ organizationId, actorUserId: user.id, action: "public_share_create", resourceType: body.resourceType, resourceId: body.resourceId, details: { expiresAt: expiresAt.toISOString(), allowDownload: body.allowDownload !== false, passwordProtected: !!body.password } });
  return { token, url: `${getRequestURL(event).origin}/share/${token}`, expiresAt, allowDownload: body.allowDownload !== false };
});
