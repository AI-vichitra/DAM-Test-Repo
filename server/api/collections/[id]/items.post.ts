import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { ulid } from "ulidx";
import { collectionItems, files, orgHierarchyNodes } from "~~/server/database/schema";
import { getCollectionAccess } from "~~/server/utils/collectionAccess";
import { requireFileDepartmentAccess, verifyBucket } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canView");
  const id = getRouterParam(event, "id")!;
  const body = await readBody<{ fileId?: string; fileIds?: string[] }>(event);
  const fileIds = [...new Set([...(body.fileIds || []), ...(body.fileId ? [body.fileId] : [])])];
  if (!fileIds.length || fileIds.length > 500) throw createError({ status: 400, message: "Select between 1 and 500 files." });
  const organizationId = (user as any).organizationId || "org_default";
  const db = useDrizzle();
  const access = await getCollectionAccess(id, organizationId, user.id);
  if (!access) throw createError({ status: 404, message: "Collection not found." });
  if (access.role !== "owner" && access.role !== "edit") throw createError({ status: 403, message: "You have view-only access to this collection." });
  const matched: Array<{ id: string; hierarchyDatasetId: string | null }> = await db.select({ id: files.id, hierarchyDatasetId: files.hierarchyDatasetId }).from(files).where(and(
    inArray(files.id, fileIds), eq(files.organizationId, organizationId), eq(files.bucketName, bucket.name), ne(files.type, "folder"), isNull(files.deletedAt),
  ));
  if (matched.length !== fileIds.length) throw createError({ status: 404, message: "One or more files were not found." });
  const collection = access.collection;
  const nodes: Array<{ id: string; parentId: string | null; nodeType: string }> = collection.companyId ? await db.select({ id: orgHierarchyNodes.id, parentId: orgHierarchyNodes.parentId, nodeType: orgHierarchyNodes.nodeType }).from(orgHierarchyNodes).where(eq(orgHierarchyNodes.organizationId, organizationId)) : [];
  for (const file of matched) {
    await requireFileDepartmentAccess(user, file.id);
    if (collection.companyId) {
      let node = nodes.find((item) => item.id === file.hierarchyDatasetId);
      while (node && node.nodeType !== "company") node = nodes.find((item) => item.id === node?.parentId);
      if (node?.id !== collection.companyId) throw createError({ status: 400, message: "Every file must be inside the collection company." });
    }
  }
  await db.insert(collectionItems).values(matched.map((file) => ({ id: ulid(), collectionId: id, fileId: file.id, createdAt: new Date() }))).onConflictDoNothing();
  await logOrganizationEvent({ organizationId, actorUserId: user.id, action: "collection_items_add", resourceType: "collection", resourceId: id, resourceName: collection.name, details: { fileIds } });
  return { added: matched.length };
});
