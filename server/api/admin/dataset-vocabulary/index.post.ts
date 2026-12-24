import { and, desc, eq } from "drizzle-orm";
import { ulid } from "ulidx";
import { hierarchyDatasetVocabulary, orgHierarchyNodes } from "~~/server/database/schema";
import { requireMinRole } from "~~/server/utils/permission";
import { seedVocabularyFoldersForVertical } from "~~/server/utils/hierarchyVocabulary";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";
import { useDrizzle } from "~~/server/utils/drizzle";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const organizationId = (user as any).organizationId || "org_default";
  const body = await readBody<{ verticalId?: string; value?: string; label?: string }>(event);
  const verticalId = String(body.verticalId || "");
  const value = String(body.value || "").trim();
  const label = String(body.label || value).trim();
  if (!verticalId || !value || value.length > 100 || !label || label.length > 100) throw createError({ status: 400, message: "Vertical, vocabulary value, and label are required (up to 100 characters)." });
  const db = useDrizzle();
  const [vertical] = await db.select({ id: orgHierarchyNodes.id }).from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.id, verticalId), eq(orgHierarchyNodes.organizationId, organizationId), eq(orgHierarchyNodes.nodeType, "vertical"),
  )).limit(1);
  if (!vertical) throw createError({ status: 404, message: "Vertical not found." });
  if ((await db.select({ id: hierarchyDatasetVocabulary.id }).from(hierarchyDatasetVocabulary).where(and(
    eq(hierarchyDatasetVocabulary.organizationId, organizationId), eq(hierarchyDatasetVocabulary.verticalId, verticalId), eq(hierarchyDatasetVocabulary.value, value),
  )).limit(1)).length) throw createError({ status: 409, message: "That dataset value already exists for this vertical." });
  const [last] = await db.select({ sortOrder: hierarchyDatasetVocabulary.sortOrder }).from(hierarchyDatasetVocabulary).where(and(
    eq(hierarchyDatasetVocabulary.organizationId, organizationId), eq(hierarchyDatasetVocabulary.verticalId, verticalId),
  )).orderBy(desc(hierarchyDatasetVocabulary.sortOrder)).limit(1);
  const [created] = await db.insert(hierarchyDatasetVocabulary).values({ id: ulid(), organizationId, verticalId, value, label, active: true, sortOrder: (last?.sortOrder ?? -1) + 1, createdAt: new Date() }).returning();
  // Only this new entry, and only in projects (companies get it as a suggestion).
  const foldersCreated = await seedVocabularyFoldersForVertical(user, organizationId, verticalId, value);
  await logOrganizationEvent({ organizationId, actorUserId: user.id, action: "dataset_vocabulary_add", resourceType: "vertical", resourceId: verticalId, resourceName: label, details: { value, foldersCreated } });
  return { ...created, foldersCreated };
});
