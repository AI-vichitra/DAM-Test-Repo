import { ulid } from "ulidx";
import { assetCollections, collectionItems, files, orgHierarchyNodes } from "~~/server/database/schema";
import { and, eq, inArray, isNull, like, ne } from "drizzle-orm";
import { verifyBucket } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { requireFileDepartmentAccess } from "~~/server/utils/permission";
import { ulid as newUlid } from "ulidx";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

export default defineEventHandler(async (event) => {
  const { user, bucket } = await verifyBucket(event, "canView");
  const body = await readBody<{ name?: string; companyId?: string; autoIncludeMatching?: boolean }>(event);
  const name = body.name?.trim();
  if (!name || name.length > 120) throw createError({ status: 400, message: "Collection name must be 1 to 120 characters." });
  if (!body.companyId) throw createError({ status: 400, message: "Choose a company for this collection." });
  const [company] = await useDrizzle().select({ id: orgHierarchyNodes.id }).from(orgHierarchyNodes).where(and(eq(orgHierarchyNodes.id, body.companyId), eq(orgHierarchyNodes.organizationId, (user as any).organizationId || "org_default"), eq(orgHierarchyNodes.nodeType, "company"))).limit(1);
  if (!company) throw createError({ status: 404, message: "Company not found in this organization." });
  const [collection] = await useDrizzle().insert(assetCollections).values({
    id: ulid(), organizationId: (user as any).organizationId || "org_default", ownerId: user.id, companyId: body.companyId, name,
    createdAt: new Date(), updatedAt: new Date(),
  }).returning();
  if (body.autoIncludeMatching !== false) {
    const nodes: Array<{ id: string; parentId: string | null; nodeType: string }> = await useDrizzle().select({ id: orgHierarchyNodes.id, parentId: orgHierarchyNodes.parentId, nodeType: orgHierarchyNodes.nodeType }).from(orgHierarchyNodes).where(eq(orgHierarchyNodes.organizationId, (user as any).organizationId || "org_default"));
    const descendants = new Set([body.companyId]);
    for (let changed = true; changed;) { changed = false; for (const node of nodes) if (node.parentId && descendants.has(node.parentId) && !descendants.has(node.id)) { descendants.add(node.id); changed = true; } }
    const datasetIds = nodes.filter((node) => node.nodeType === "dataset" && descendants.has(node.id)).map((node) => node.id);
    if (datasetIds.length) {
      const matches = await useDrizzle().select({ id: files.id }).from(files).where(and(eq(files.organizationId, (user as any).organizationId || "org_default"), eq(files.bucketName, bucket.name), ne(files.type, "folder"), isNull(files.deletedAt), inArray(files.hierarchyDatasetId, datasetIds), like(files.name, `%${name}%`)));
      const allowed = [];
      for (const file of matches) { try { await requireFileDepartmentAccess(user, file.id); allowed.push(file.id); } catch {} }
      if (allowed.length) await useDrizzle().insert(collectionItems).values(allowed.map((fileId) => ({ id: newUlid(), collectionId: collection.id, fileId, createdAt: new Date() }))).onConflictDoNothing();
    }
  }
  await logOrganizationEvent({ organizationId: (user as any).organizationId || "org_default", actorUserId: user.id, action: "collection_create", resourceType: "collection", resourceId: collection.id, resourceName: collection.name, details: { companyId: body.companyId } });
  return collection;
});
