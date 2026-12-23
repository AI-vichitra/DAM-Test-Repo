import { and, eq, isNull } from "drizzle-orm";
import { orgHierarchyNodes } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";

export const HIERARCHY_TYPES = ["vertical", "company", "project", "dataset"] as const;
export type HierarchyType = (typeof HIERARCHY_TYPES)[number];

const REQUIRED_PARENT: Record<HierarchyType, HierarchyType | null> = {
  vertical: null,
  company: "vertical",
  project: "company",
  dataset: "project",
};

export async function validateHierarchyParent(orgId: string, type: HierarchyType, parentId: string | null) {
  const expectedType = REQUIRED_PARENT[type];
  if (!expectedType) {
    if (parentId) throw createError({ status: 400, message: "Verticals belong directly to the organization." });
    return null;
  }
  if (!parentId) throw createError({ status: 400, message: `${type} requires a ${expectedType} parent.` });
  const [parent] = await useDrizzle().select().from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.id, parentId),
    eq(orgHierarchyNodes.organizationId, orgId),
    eq(orgHierarchyNodes.nodeType, expectedType),
  )).limit(1);
  if (!parent) throw createError({ status: 404, message: `Parent ${expectedType} not found in this organization.` });
  return parent;
}

export async function getHierarchyChildren(orgId: string, parentId: string) {
  return useDrizzle().select().from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.organizationId, orgId),
    eq(orgHierarchyNodes.parentId, parentId),
  ));
}

export async function listHierarchyRoots(orgId: string) {
  return useDrizzle().select().from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.organizationId, orgId),
    isNull(orgHierarchyNodes.parentId),
  ));
}
