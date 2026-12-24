import { and, eq } from "drizzle-orm";
import { hierarchyDatasetVocabulary } from "~~/server/database/schema";
import { requireMinRole } from "~~/server/utils/permission";
import { seedVocabularyFoldersForVertical } from "~~/server/utils/hierarchyVocabulary";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";
import { useDrizzle } from "~~/server/utils/drizzle";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const organizationId = (user as any).organizationId || "org_default";
  const id = getRouterParam(event, "id")!;
  const body = await readBody<{ active?: boolean }>(event);
  if (typeof body.active !== "boolean") throw createError({ status: 400, message: "Active must be true or false." });
  const db = useDrizzle();
  const [row] = await db.select().from(hierarchyDatasetVocabulary).where(and(
    eq(hierarchyDatasetVocabulary.id, id), eq(hierarchyDatasetVocabulary.organizationId, organizationId),
  )).limit(1);
  if (!row) throw createError({ status: 404, message: "Dataset vocabulary value not found." });
  const [updated] = await db.update(hierarchyDatasetVocabulary).set({ active: body.active }).where(eq(hierarchyDatasetVocabulary.id, id)).returning();
  const foldersCreated = body.active ? await seedVocabularyFoldersForVertical(user, organizationId, row.verticalId, row.value) : 0;
  await logOrganizationEvent({ organizationId, actorUserId: user.id, action: body.active ? "dataset_vocabulary_activate" : "dataset_vocabulary_deactivate", resourceType: "vertical", resourceId: row.verticalId, resourceName: row.label, details: { value: row.value, foldersCreated } });
  return { ...updated, foldersCreated };
});
