import { and, eq, inArray, isNull } from "drizzle-orm";
import { ulid } from "ulidx";
import { assetCollections, assetGroups, assetShares, files, users } from "~~/server/database/schema";
import { getCollectionAccess } from "~~/server/utils/collectionAccess";
import { requireFileDepartmentAccess, verifyBucket } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canShare");
  const body = await readBody<{ resourceType?: string; resourceId?: string; emails?: string[]; groupIds?: string[]; role?: string; expiresAt?: string | null }>(event);
  const resourceType = body.resourceType;
  if (!resourceType || !["file", "folder", "collection"].includes(resourceType) || !body.resourceId) throw createError({ status: 400, message: "Choose a file, folder, or collection to share." });
  const emailsInput = Array.isArray(body.emails) ? body.emails : [];
  const groupIds = Array.isArray(body.groupIds) ? [...new Set(body.groupIds)] : [];
  if (!emailsInput.length && !groupIds.length) throw createError({ status: 400, message: "Choose at least one user or group." });
  if (emailsInput.length > 100 || groupIds.length > 100) throw createError({ status: 400, message: "Share with at most 100 users and 100 groups at a time." });
  const role = body.role || "view";
  if (!["view", "edit"].includes(role)) throw createError({ status: 400, message: "Share role must be view or edit." });
  const organizationId = (user as any).organizationId || "org_default";
  const db = useDrizzle();
  if (resourceType === "collection") {
    const access = await getCollectionAccess(body.resourceId, organizationId, user.id);
    if (!access || (access.role !== "owner" && access.role !== "edit")) throw createError({ status: 404, message: "Collection not found or not shareable." });
  } else {
    const [file] = await db.select({ id: files.id, type: files.type }).from(files).where(and(eq(files.id, body.resourceId), eq(files.bucketName, bucket.name), eq(files.organizationId, organizationId), isNull(files.deletedAt))).limit(1);
    if (!file) throw createError({ status: 404, message: "File not found." });
    if ((resourceType === "folder") !== (file.type === "folder")) throw createError({ status: 400, message: "Choose a resource matching the selected share type." });
    await requireFileDepartmentAccess(user, file.id);
  }
  const emails = [...new Set(emailsInput.map((email) => email.trim().toLowerCase()))];
  const recipients = await db.select({ id: users.id, email: users.email }).from(users).where(and(eq(users.organizationId, organizationId), eq(users.approvalStatus, "active"), inArray(users.email, emails)));
  if (recipients.length !== emails.length) throw createError({ status: 404, message: "Every recipient must already be an active account in this organization." });
  const groups = groupIds.length ? await db.select({ id: assetGroups.id }).from(assetGroups).where(and(eq(assetGroups.organizationId, organizationId), inArray(assetGroups.id, groupIds))) : [];
  if (groups.length !== groupIds.length) throw createError({ status: 404, message: "One or more sharing groups were not found in this organization." });
  const expiresAt = body.expiresAt ? new Date(body.expiresAt) : null;
  if (expiresAt && (!Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date())) throw createError({ status: 400, message: "Share expiry must be a future date." });
  const targets = [...recipients.map((target) => ({ id: target.id, targetType: "user" as const })), ...groups.map((target) => ({ id: target.id, targetType: "group" as const }))];
  for (const target of targets) {
    const existing = await db.select({ id: assetShares.id }).from(assetShares).where(and(eq(assetShares.organizationId, organizationId), eq(assetShares.resourceType, resourceType), eq(assetShares.resourceId, body.resourceId), eq(assetShares.targetType, target.targetType), eq(assetShares.targetUserId, target.id), isNull(assetShares.revokedAt))).limit(1);
    if (existing.length) await db.update(assetShares).set({ role, targetType: target.targetType, expiresAt, createdBy: user.id, createdAt: new Date() }).where(eq(assetShares.id, existing[0]!.id));
    else await db.insert(assetShares).values({ id: ulid(), organizationId, resourceType, resourceId: body.resourceId, targetType: target.targetType, targetUserId: target.id, role, createdBy: user.id, expiresAt, createdAt: new Date() });
  }
  await logOrganizationEvent({ organizationId, actorUserId: user.id, action: "asset_share_create", resourceType, resourceId: body.resourceId, resourceName: body.resourceId, details: { role, users: recipients.length, groups: groups.length, expiresAt: expiresAt?.toISOString() || null } });
  return { shared: targets.length, users: recipients.length, groups: groups.length };
});
