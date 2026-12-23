import { and, asc, eq } from "drizzle-orm";
import { hierarchyDatasetVocabulary, orgHierarchyNodes } from "~~/server/database/schema";
import { requireMinRole } from "~~/server/utils/permission";
import { ensureHierarchyDatasetVocabulary } from "~~/server/utils/hierarchyVocabulary";
import { useDrizzle } from "~~/server/utils/drizzle";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const organizationId = (user as any).organizationId || "org_default";
  const verticalId = String(getQuery(event).verticalId || "");
  if (!verticalId) throw createError({ status: 400, message: "Choose a vertical." });
  const [vertical] = await useDrizzle().select({ id: orgHierarchyNodes.id }).from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.id, verticalId), eq(orgHierarchyNodes.organizationId, organizationId), eq(orgHierarchyNodes.nodeType, "vertical"),
  )).limit(1);
  if (!vertical) throw createError({ status: 404, message: "Vertical not found." });
  await ensureHierarchyDatasetVocabulary(organizationId, verticalId);
  return useDrizzle().select().from(hierarchyDatasetVocabulary).where(and(
    eq(hierarchyDatasetVocabulary.organizationId, organizationId), eq(hierarchyDatasetVocabulary.verticalId, verticalId),
  )).orderBy(asc(hierarchyDatasetVocabulary.sortOrder), asc(hierarchyDatasetVocabulary.label));
});
