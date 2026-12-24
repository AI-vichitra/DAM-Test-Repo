import { ulid } from "ulidx";
import { eq, and, isNull } from "drizzle-orm";
import { orgHierarchyNodes } from "~~/server/database/schema";
import { requireMinRole } from "~~/server/utils/permission";
import { HIERARCHY_TYPES, validateHierarchyParent } from "~~/server/utils/orgHierarchy";
import { useDrizzle } from "~~/server/utils/drizzle";
import { createHierarchyStorageFolder, getHierarchyStorageParent } from "~~/server/utils/hierarchyStorage";
import { refreshHierarchyDatasetAssignments } from "~~/server/utils/hierarchyDataset";
import { ensureHierarchyDatasetVocabulary, ensureDatasetFolderForContainer } from "~~/server/utils/hierarchyVocabulary";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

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
  const parent = await getHierarchyStorageParent(user, parentId, orgId);
  const storageFolder = await createHierarchyStorageFolder(user, name, parent);
  const [created] = await useDrizzle().insert(orgHierarchyNodes).values({
    id: ulid(), organizationId: orgId, nodeType, name, parentId,
    ...storageFolder,
    status: "active", metadata: body.metadata || null, createdBy: user.id,
    createdAt: now, updatedAt: now,
  }).returning();
  if (nodeType === "vertical") await ensureHierarchyDatasetVocabulary(orgId, created.id);
  // Projects get the standard data sets; companies are offered them as suggestions.
  if (nodeType === "project") {
    const verticalId = (await useDrizzle().select({ parentId: orgHierarchyNodes.parentId }).from(orgHierarchyNodes).where(eq(orgHierarchyNodes.id, parentId!)).limit(1))[0]?.parentId;
    if (verticalId) await ensureDatasetFolderForContainer(user, orgId, verticalId, created);
  }
  if (nodeType === "dataset") await refreshHierarchyDatasetAssignments(orgId);
  await logOrganizationEvent({ organizationId: orgId, actorUserId: user.id, action: `${nodeType}_create`, resourceType: nodeType, resourceId: created.id, resourceName: name, details: { parentId } });
  return created;
});
