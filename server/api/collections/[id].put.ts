import { and, eq } from "drizzle-orm";
import { assetCollections } from "~~/server/database/schema";
import { verifyBucket } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

export default defineEventHandler(async (event) => {
  const { user } = await verifyBucket(event, "canView");
  const id = getRouterParam(event, "id")!;
  const name = (await readBody<{ name?: string }>(event)).name?.trim();
  if (!name || name.length > 120) throw createError({ status: 400, message: "Collection name must be 1 to 120 characters." });
  const [updated] = await useDrizzle().update(assetCollections).set({ name, updatedAt: new Date() }).where(and(
    eq(assetCollections.id, id), eq(assetCollections.organizationId, (user as any).organizationId || "org_default"), eq(assetCollections.ownerId, user.id),
  )).returning();
  if (!updated) throw createError({ status: 404, message: "Collection not found." });
  await logOrganizationEvent({ organizationId: (user as any).organizationId || "org_default", actorUserId: user.id, action: "collection_rename", resourceType: "collection", resourceId: id, resourceName: name });
  return updated;
});
