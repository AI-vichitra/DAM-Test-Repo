import { and, eq, isNull } from "drizzle-orm";
import { assetShares } from "~~/server/database/schema";
import { verifyBucket } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

export default defineEventHandler(async (event) => {
  const { user } = await verifyBucket(event, "canShare");
  const organizationId = (user as any).organizationId || "org_default";
  const id = getRouterParam(event, "id")!;
  const body = await readBody<{ role?: string; expiresAt?: string | null }>(event);
  if (body.role !== undefined && !["view", "edit"].includes(body.role)) throw createError({ status: 400, message: "Share permission must be view or edit." });
  let expiresAt: Date | null | undefined;
  if (body.expiresAt !== undefined) {
    expiresAt = body.expiresAt ? new Date(body.expiresAt) : null;
    if (expiresAt && (!Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date())) throw createError({ status: 400, message: "Expiry must be a future date." });
  }
  const db = useDrizzle();
  const [share] = await db.select().from(assetShares).where(and(eq(assetShares.id, id), eq(assetShares.organizationId, organizationId), isNull(assetShares.revokedAt))).limit(1);
  if (!share) throw createError({ status: 404, message: "Active share not found." });
  if (share.createdBy !== user.id && (user as any).role !== "admin") throw createError({ status: 403, message: "Only the share owner or an administrator can update it." });
  const update: Record<string, unknown> = {};
  if (body.role !== undefined) update.role = body.role;
  if (expiresAt !== undefined) update.expiresAt = expiresAt;
  await db.update(assetShares).set(update).where(eq(assetShares.id, id));
  await logOrganizationEvent({ organizationId, actorUserId: user.id, action: "asset_share_update", resourceType: share.resourceType, resourceId: share.resourceId, details: { shareId: id, role: body.role ?? share.role, expiresAt: expiresAt === undefined ? share.expiresAt?.toISOString() || null : expiresAt?.toISOString() || null } });
  return { id, role: body.role ?? share.role, expiresAt: expiresAt === undefined ? share.expiresAt : expiresAt };
});
