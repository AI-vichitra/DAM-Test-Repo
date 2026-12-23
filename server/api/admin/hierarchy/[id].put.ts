import { and, eq, isNull, ne } from "drizzle-orm";
import { files, orgHierarchyNodes } from "~~/server/database/schema";
import { requireMinRole } from "~~/server/utils/permission";
import { HIERARCHY_TYPES, validateHierarchyParent } from "~~/server/utils/orgHierarchy";
import { refreshHierarchyDatasetAssignments } from "~~/server/utils/hierarchyDataset";
import { useDrizzle } from "~~/server/utils/drizzle";
import { getGDriveUploadAccess } from "~~/server/utils/gdrive-access";
import { getAuthorizedGDriveFolder } from "~~/server/utils/gdrive";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const orgId = (user as any).organizationId || "org_default";
  const id = getRouterParam(event, "id");
  const body = await readBody<{ name?: string; parentId?: string | null; status?: string; folderId?: string | null; gdriveFolderId?: string | null; metadata?: Record<string, unknown> }>(event);
  const [existing] = await useDrizzle().select().from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.id, id!), eq(orgHierarchyNodes.organizationId, orgId),
  )).limit(1);
  if (!existing) throw createError({ status: 404, message: "Hierarchy node not found." });
  const name = body.name === undefined ? existing.name : body.name.trim();
  if (!name || name.length > 200) throw createError({ status: 400, message: "Name must be between 1 and 200 characters." });
  const parentId = body.parentId === undefined ? existing.parentId : body.parentId || null;
  if (parentId === existing.id) throw createError({ status: 400, message: "A node cannot be its own parent." });
  if (body.status !== undefined && body.status !== "active" && body.status !== "inactive") {
    throw createError({ status: 400, message: "Status must be active or inactive." });
  }
  await validateHierarchyParent(orgId, existing.nodeType as (typeof HIERARCHY_TYPES)[number], parentId);

  let folderId = existing.folderId;
  let gdriveFolderId = existing.gdriveFolderId;
  if (body.folderId !== undefined) {
    folderId = body.folderId || null;
    if (folderId) gdriveFolderId = null;
    if (folderId) {
      if (existing.nodeType !== "dataset") throw createError({ status: 400, message: "Only datasets can be linked to a storage folder." });
      const [folder] = await useDrizzle().select({ id: files.id }).from(files).where(and(
        eq(files.id, folderId),
        eq(files.organizationId, orgId),
        eq(files.type, "folder"),
        isNull(files.deletedAt),
      )).limit(1);
      if (!folder) throw createError({ status: 404, message: "Storage folder not found in this organization." });
      const [otherLink] = await useDrizzle().select({ id: orgHierarchyNodes.id }).from(orgHierarchyNodes).where(and(
        eq(orgHierarchyNodes.organizationId, orgId),
        eq(orgHierarchyNodes.folderId, folderId),
        ne(orgHierarchyNodes.id, existing.id),
      )).limit(1);
      if (otherLink) throw createError({ status: 409, message: "This storage folder is already linked to another hierarchy node." });
    }
  }
  if (body.gdriveFolderId !== undefined) {
    gdriveFolderId = body.gdriveFolderId || null;
    if (gdriveFolderId) folderId = null;
    if (gdriveFolderId) {
      if (existing.nodeType !== "dataset") throw createError({ status: 400, message: "Only datasets can be linked to a Google Drive folder." });
      const driveAccess = await getGDriveUploadAccess(user);
      const driveFolder = await getAuthorizedGDriveFolder(driveAccess.token, gdriveFolderId, driveAccess.allowedRootIds);
      const [otherLink] = await useDrizzle().select({ id: orgHierarchyNodes.id }).from(orgHierarchyNodes).where(and(
        eq(orgHierarchyNodes.organizationId, orgId),
        eq(orgHierarchyNodes.gdriveFolderId, gdriveFolderId),
        ne(orgHierarchyNodes.id, existing.id),
      )).limit(1);
      if (otherLink) throw createError({ status: 409, message: "This Google Drive folder is already linked to another hierarchy node." });
    }
  }

  if (parentId) {
    const allNodes = await useDrizzle().select({ id: orgHierarchyNodes.id, parentId: orgHierarchyNodes.parentId })
      .from(orgHierarchyNodes).where(eq(orgHierarchyNodes.organizationId, orgId));
    const descendants = new Set<string>([existing.id]);
    let expanded = true;
    while (expanded) {
      expanded = false;
      for (const node of allNodes) {
        if (node.parentId && descendants.has(node.parentId) && !descendants.has(node.id)) {
          descendants.add(node.id);
          expanded = true;
        }
      }
    }
    if (descendants.has(parentId)) throw createError({ status: 400, message: "A node cannot be moved beneath one of its descendants." });
  }

  const siblingConditions = [
    eq(orgHierarchyNodes.organizationId, orgId),
    eq(orgHierarchyNodes.nodeType, existing.nodeType),
    eq(orgHierarchyNodes.name, name),
    ne(orgHierarchyNodes.id, existing.id),
    parentId ? eq(orgHierarchyNodes.parentId, parentId) : isNull(orgHierarchyNodes.parentId),
  ];
  const duplicate = await useDrizzle().select({ id: orgHierarchyNodes.id }).from(orgHierarchyNodes).where(and(...siblingConditions)).limit(1);
  if (duplicate.length) throw createError({ status: 409, message: `A ${existing.nodeType} named '${name}' already exists at this level.` });

  const [updated] = await useDrizzle().update(orgHierarchyNodes).set({
    name,
    parentId,
    folderId,
    gdriveFolderId,
    status: body.status ?? existing.status,
    metadata: body.metadata === undefined ? existing.metadata : body.metadata,
    updatedAt: new Date(),
  }).where(and(eq(orgHierarchyNodes.id, existing.id), eq(orgHierarchyNodes.organizationId, orgId))).returning();
  if ((body.folderId !== undefined && folderId !== existing.folderId) || (body.gdriveFolderId !== undefined && gdriveFolderId !== existing.gdriveFolderId)) {
    await refreshHierarchyDatasetAssignments(orgId);
  }
  return updated;
});
