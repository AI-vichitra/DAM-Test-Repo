import { ulid } from "ulidx";
import { eq, and, isNull } from "drizzle-orm";
import { orgHierarchyNodes } from "~~/server/database/schema";
import { requireMinRole } from "~~/server/utils/permission";
import { HIERARCHY_TYPES, validateHierarchyParent } from "~~/server/utils/orgHierarchy";
import { useDrizzle } from "~~/server/utils/drizzle";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const orgId = (user as any).organizationId || "org_default";
  const body = await readBody<{ nodeType?: string; name?: string; parentId?: string | null; metadata?: Record<string, unknown> }>(event);
  if (!HIERARCHY_TYPES.includes(body.nodeType as any)) throw createError({ status: 400, message: "Invalid hierarchy node type." });
  const nodeType = body.nodeType as (typeof HIERARCHY_TYPES)[number];
  const name = body.name?.trim();
  if (!name || name.length > 200) throw createError({ status: 400, message: "Name must be between 1 and 200 characters." });
  const parentId = body.parentId || null;
  await validateHierarchyParent(orgId, nodeType, parentId);
  const duplicateConditions = [
    eq(orgHierarchyNodes.organizationId, orgId),
    eq(orgHierarchyNodes.nodeType, nodeType),
    eq(orgHierarchyNodes.name, name),
    parentId ? eq(orgHierarchyNodes.parentId, parentId) : isNull(orgHierarchyNodes.parentId),
  ];
  const duplicate = await useDrizzle().select({ id: orgHierarchyNodes.id }).from(orgHierarchyNodes).where(and(...duplicateConditions));
  if (duplicate.length) throw createError({ status: 409, message: `A ${nodeType} named '${name}' already exists in this organization.` });
  const now = new Date();
  const [created] = await useDrizzle().insert(orgHierarchyNodes).values({
    id: ulid(), organizationId: orgId, nodeType, name, parentId,
    status: "active", metadata: body.metadata || null, createdBy: user.id,
    createdAt: now, updatedAt: now,
  }).returning();
  return created;
});
