import { and, eq } from "drizzle-orm";
import { orgHierarchyNodes } from "~~/server/database/schema";
import { verifyBucket } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";

export default defineEventHandler(async (event) => {
  const { user } = await verifyBucket(event, "canView");
  return useDrizzle().select({ id: orgHierarchyNodes.id, name: orgHierarchyNodes.name, parentId: orgHierarchyNodes.parentId }).from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.organizationId, (user as any).organizationId || "org_default"), eq(orgHierarchyNodes.nodeType, "company"), eq(orgHierarchyNodes.status, "active"),
  )).orderBy(orgHierarchyNodes.name);
});
