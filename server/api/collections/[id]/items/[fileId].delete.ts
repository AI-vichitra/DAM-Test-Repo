import { and, eq } from "drizzle-orm";
import { collectionItems } from "~~/server/database/schema";
import { verifyBucket } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { getCollectionAccess } from "~~/server/utils/collectionAccess";

export default defineEventHandler(async (event) => {
  const { user } = await verifyBucket(event, "canView");
  const id = getRouterParam(event, "id")!;
  const fileId = getRouterParam(event, "fileId")!;
  const db = useDrizzle();
  const access = await getCollectionAccess(id, (user as any).organizationId || "org_default", user.id);
  if (!access) throw createError({ status: 404, message: "Collection not found." });
  if (access.role !== "owner" && access.role !== "edit") throw createError({ status: 403, message: "You have view-only access to this collection." });
  await db.delete(collectionItems).where(and(eq(collectionItems.collectionId, id), eq(collectionItems.fileId, fileId)));
  return { removed: true };
});
