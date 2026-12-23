import { and, eq, isNull } from "drizzle-orm";
import { createHash } from "node:crypto";
import { assetShareLinks } from "~~/server/database/schema";
import { verifyBucket } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

export default defineEventHandler(async (event) => {
  const { user } = await verifyBucket(event, "canShare");
  const organizationId = (user as any).organizationId || "org_default";
  const id = getRouterParam(event, "id")!;
  const body = await readBody<{ expiresAt?: string | null; allowDownload?: boolean; password?: string | null }>(event);
  let expiresAt: Date | null | undefined;
  if (body.expiresAt !== undefined) {
    expiresAt = body.expiresAt ? new Date(body.expiresAt) : null;
    if (!expiresAt || !Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date()) throw createError({ status: 400, message: "Expiry must be a future date." });
  }
  if (body.password && (body.password.length < 8 || body.password.length > 200)) throw createError({ status: 400, message: "Share-link passwords must be 8 to 200 characters." });
  const db = useDrizzle();
  const [link] = await db.select().from(assetShareLinks).where(and(eq(assetShareLinks.id, id), eq(assetShareLinks.organizationId, organizationId), isNull(assetShareLinks.revokedAt))).limit(1);
  if (!link) throw createError({ status: 404, message: "Active share link not found." });
  if (link.createdBy !== user.id && (user as any).role !== "admin") throw createError({ status: 403, message: "Only the link owner or an administrator can update it." });
  const update: Record<string, unknown> = {};
  if (expiresAt !== undefined) update.expiresAt = expiresAt;
  if (body.allowDownload !== undefined) update.allowDownload = body.allowDownload;
  if (body.password !== undefined) update.passwordHash = body.password ? createHash("sha256").update(body.password).digest("hex") : null;
  await db.update(assetShareLinks).set(update).where(eq(assetShareLinks.id, id));
  await logOrganizationEvent({ organizationId, actorUserId: user.id, action: "public_share_update", resourceType: link.resourceType, resourceId: link.resourceId, details: { linkId: id, expiresAt: expiresAt === undefined ? link.expiresAt.toISOString() : expiresAt?.toISOString() || null, allowDownload: body.allowDownload ?? link.allowDownload, passwordChanged: body.password !== undefined } });
  return { id, expiresAt: expiresAt === undefined ? link.expiresAt : expiresAt, allowDownload: body.allowDownload ?? link.allowDownload };
});
