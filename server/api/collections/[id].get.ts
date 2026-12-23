import { and, eq, isNull } from "drizzle-orm";
import { collectionItems, files } from "~~/server/database/schema";
import { requireFileViewAccess, verifyBucket } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { getCollectionAccess } from "~~/server/utils/collectionAccess";

export default defineEventHandler(async (event) => {
  const { user } = await verifyBucket(event, "canView");
  const id = getRouterParam(event, "id")!;
  const organizationId = (user as any).organizationId || "org_default";
  const db = useDrizzle();
  const access = await getCollectionAccess(id, organizationId, user.id);
  if (!access) throw createError({ status: 404, message: "Collection not found." });
  const { collection } = access;
  const items = await db.select({ id: files.id, name: files.name, type: files.type, size: files.size, contentType: files.contentType, path: files.path, createdAt: files.createdAt })
    .from(collectionItems).innerJoin(files, eq(files.id, collectionItems.fileId)).where(and(
      eq(collectionItems.collectionId, id), eq(files.organizationId, organizationId), isNull(files.deletedAt),
    ));
  const visible = [];
  for (const item of items) {
    try { await requireFileViewAccess(user, item.id); visible.push(item); } catch {}
  }
  return { ...collection, access: access.role, items: visible };
});
