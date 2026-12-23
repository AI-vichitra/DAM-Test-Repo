import { and, eq } from "drizzle-orm";
import { orgHierarchyNodes } from "~~/server/database/schema";
import { requireMinRole } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const orgId = (user as any).organizationId || "org_default";
  const id = getRouterParam(event, "id");
  const [node] = await useDrizzle().select().from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.id, id!), eq(orgHierarchyNodes.organizationId, orgId),
  )).limit(1);
  if (!node) throw createError({ status: 404, message: "Hierarchy node not found." });
  const children = await useDrizzle().select({ id: orgHierarchyNodes.id }).from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.organizationId, orgId), eq(orgHierarchyNodes.parentId, node.id),
  )).limit(1);
  if (children.length) throw createError({ status: 409, message: "Move or delete child nodes before deleting this node." });
  // A hierarchy node is metadata. Deleting its mapping must never delete the
  // underlying storage folder or its files.
  await useDrizzle().delete(orgHierarchyNodes).where(and(eq(orgHierarchyNodes.id, node.id), eq(orgHierarchyNodes.organizationId, orgId)));
  await logOrganizationEvent({ organizationId: orgId, actorUserId: user.id, action: `${node.nodeType}_delete`, resourceType: node.nodeType, resourceId: node.id, resourceName: node.name });
  return { deleted: true, id: node.id };
});
