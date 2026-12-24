import { and, eq, isNull, inArray, ne } from "drizzle-orm";
import { files, orgHierarchyNodes } from "~~/server/database/schema";
import { requireFileDepartmentAccess, verifyBucket } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";

export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canView");
  const companyId = getQuery(event).companyId?.toString();
  const organizationId = (user as any).organizationId || "org_default";
  let datasetIds: string[] | undefined;
  if (companyId) {
    const nodes: Array<{ id: string; parentId: string | null; nodeType: string }> = await useDrizzle().select({ id: orgHierarchyNodes.id, parentId: orgHierarchyNodes.parentId, nodeType: orgHierarchyNodes.nodeType }).from(orgHierarchyNodes).where(eq(orgHierarchyNodes.organizationId, organizationId));
    if (!nodes.some((node) => node.id === companyId && node.nodeType === "company")) throw createError({ status: 404, message: "Company not found." });
    const descendants = new Set([companyId]);
    for (let changed = true; changed;) { changed = false; for (const node of nodes) if (node.parentId && descendants.has(node.parentId) && !descendants.has(node.id)) { descendants.add(node.id); changed = true; } }
    datasetIds = nodes.filter((node) => node.nodeType === "dataset" && descendants.has(node.id)).map((node) => node.id);
  }
  const conditions = [
    eq(files.organizationId, (user as any).organizationId || "org_default"), eq(files.bucketName, bucket.name), ne(files.type, "folder"), isNull(files.deletedAt),
  ];
  if (datasetIds) conditions.push(datasetIds.length ? inArray(files.hierarchyDatasetId, datasetIds) : eq(files.id, ""));
  const rows: Array<{ id: string; name: string; path: string }> = await useDrizzle().select({ id: files.id, name: files.name, path: files.path }).from(files).where(and(...conditions)).limit(1000);
  const allowed = [];
  for (const file of rows) {
    try { await requireFileDepartmentAccess(user, file.id); allowed.push(file); } catch {}
  }
  return allowed;
});
