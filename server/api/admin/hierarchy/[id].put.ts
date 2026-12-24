import { and, eq, isNull, ne } from "drizzle-orm";
import { clientGroups, files, orgHierarchyNodes } from "~~/server/database/schema";
import { requireMinRole } from "~~/server/utils/permission";
import { HIERARCHY_TYPES, validateHierarchyParent } from "~~/server/utils/orgHierarchy";
import { refreshHierarchyDatasetAssignments, renameHierarchyGeneratedAssetNames } from "~~/server/utils/hierarchyDataset";
import { useDrizzle } from "~~/server/utils/drizzle";
import { getGDriveUploadAccess } from "~~/server/utils/gdrive-access";
import { getAuthorizedGDriveFolder, renameGDriveFolder } from "~~/server/utils/gdrive";
import { moveItem, renameItem } from "~~/server/utils/db";
import { getHierarchyStorageParent } from "~~/server/utils/hierarchyStorage";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";
import { markVocabularyRemoved } from "~~/server/utils/hierarchyVocabulary";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const orgId = (user as any).organizationId || "org_default";
  const id = getRouterParam(event, "id");
  const body = await readBody<{ name?: string; parentId?: string | null; status?: string; folderId?: string | null; gdriveFolderId?: string | null; clientGroupId?: string | null; metadata?: Record<string, unknown> }>(event);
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
  let clientGroupId = existing.clientGroupId;
  if (body.clientGroupId !== undefined) {
    if (existing.nodeType !== "company") throw createError({ status: 400, message: "Client groups can only be assigned to companies." });
    clientGroupId = body.clientGroupId || null;
    if (clientGroupId) {
      const [group] = await useDrizzle().select({ id: clientGroups.id }).from(clientGroups).where(and(eq(clientGroups.id, clientGroupId), eq(clientGroups.organizationId, orgId))).limit(1);
      if (!group) throw createError({ status: 404, message: "Client group not found." });
    }
  }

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

  // Moving a node (e.g. a project to another company) moves its storage folder
  // with it, so All assets keeps mirroring the structure.
  const parentChanged = (existing.parentId || null) !== (parentId || null);
  let moveTargetFolderId: string | null = null;
  if (parentChanged) {
    if (existing.gdriveFolderId && !existing.folderId) {
      throw createError({ status: 400, message: "Moving Google Drive structure folders is not supported yet." });
    }
    if (existing.folderId) {
      const parentStorage = parentId ? await getHierarchyStorageParent(user, parentId, orgId) : null;
      moveTargetFolderId = parentStorage?.folderId || "root";
      let parentPath = "org";
      if (moveTargetFolderId !== "root") {
        const [parentFolder] = await useDrizzle().select({ path: files.path }).from(files).where(and(
          eq(files.id, moveTargetFolderId), eq(files.organizationId, orgId), isNull(files.deletedAt),
        )).limit(1);
        if (!parentFolder) throw createError({ status: 409, message: "The new parent's storage folder is unavailable." });
        parentPath = parentFolder.path;
      }
      const [clash] = await useDrizzle().select({ id: files.id }).from(files).where(and(
        eq(files.organizationId, orgId), eq(files.path, `${parentPath}/${name}`), isNull(files.deletedAt), ne(files.id, existing.folderId),
      )).limit(1);
      if (clash) throw createError({ status: 409, message: `The destination already has a folder or file named '${name}'. Rename it first.` });
    }
  }

  const generatedFileNames = name !== existing.name ? await renameHierarchyGeneratedAssetNames(orgId, existing.id, existing.name, name) : { renamed: 0, skipped: 0 };
  if (name !== existing.name && existing.folderId) {
    await renameItem("org", existing.folderId, name, orgId);
  }
  if (name !== existing.name && existing.gdriveFolderId) {
    const driveAccess = await getGDriveUploadAccess(user);
    await renameGDriveFolder(driveAccess.token, existing.gdriveFolderId, name);
  }

  if (parentChanged && existing.folderId && moveTargetFolderId) {
    await moveItem("org", existing.folderId, moveTargetFolderId, orgId);
  }

  const [updated] = await useDrizzle().update(orgHierarchyNodes).set({
    name,
    parentId,
    folderId,
    gdriveFolderId,
    clientGroupId,
    status: body.status ?? existing.status,
    metadata: body.metadata === undefined ? existing.metadata : body.metadata,
    accountOwnerEmail: body.metadata && Object.hasOwn(body.metadata, "accountOwnerEmail") ? String(body.metadata.accountOwnerEmail || "").trim() || null : existing.accountOwnerEmail,
    contractRef: body.metadata && Object.hasOwn(body.metadata, "contractRef") ? String(body.metadata.contractRef || "").trim() || null : existing.contractRef,
    startDate: body.metadata && Object.hasOwn(body.metadata, "startDate") ? String(body.metadata.startDate || "").trim() || null : existing.startDate,
    endDate: body.metadata && Object.hasOwn(body.metadata, "endDate") ? String(body.metadata.endDate || "").trim() || null : existing.endDate,
    restricted: body.metadata && Object.hasOwn(body.metadata, "restricted") ? body.metadata.restricted === true : existing.restricted,
    updatedAt: new Date(),
  }).where(and(eq(orgHierarchyNodes.id, existing.id), eq(orgHierarchyNodes.organizationId, orgId))).returning();
  if ((body.folderId !== undefined && folderId !== existing.folderId) || (body.gdriveFolderId !== undefined && gdriveFolderId !== existing.gdriveFolderId)) {
    await refreshHierarchyDatasetAssignments(orgId);
  }
  if (parentChanged) {
    // A standard data set moved away must not be re-created in its old place.
    if (existing.nodeType === "dataset" && existing.parentId) {
      const [oldParent] = await useDrizzle().select().from(orgHierarchyNodes).where(and(eq(orgHierarchyNodes.id, existing.parentId), eq(orgHierarchyNodes.organizationId, orgId))).limit(1);
      await markVocabularyRemoved(orgId, oldParent, (existing.metadata as any)?.vocabularyValue);
    }
    await refreshHierarchyDatasetAssignments(orgId);
    await logOrganizationEvent({ organizationId: orgId, actorUserId: user.id, action: `${existing.nodeType}_move`, resourceType: existing.nodeType, resourceId: existing.id, resourceName: name, details: { fromParentId: existing.parentId, toParentId: parentId } });
  }
  if (name !== existing.name) await logOrganizationEvent({ organizationId: orgId, actorUserId: user.id, action: `${existing.nodeType}_rename`, resourceType: existing.nodeType, resourceId: existing.id, resourceName: name, details: { oldName: existing.name, generatedFileNamesRenamed: generatedFileNames.renamed } });
  const audit = (action: string, details: Record<string, unknown>) => logOrganizationEvent({ organizationId: orgId, actorUserId: user.id, action: `${existing.nodeType}_${action}`, resourceType: existing.nodeType, resourceId: existing.id, resourceName: name, details });
  if (body.metadata !== undefined) {
    // Record only what changed, so the activity log can say it in words.
    const before: Record<string, unknown> = {
      ...((existing.metadata as Record<string, unknown>) || {}),
      accountOwnerEmail: existing.accountOwnerEmail ?? (existing.metadata as any)?.accountOwnerEmail,
      contractRef: existing.contractRef ?? (existing.metadata as any)?.contractRef,
      startDate: existing.startDate ?? (existing.metadata as any)?.startDate,
      endDate: existing.endDate ?? (existing.metadata as any)?.endDate,
      restricted: (existing.restricted as unknown) === true || (existing.restricted as unknown) === 1 || (existing.metadata as any)?.restricted === true,
    };
    const internalKeys = new Set(["vocabularyValue", "datasetsSeeded"]);
    // SQLite returns booleans as 1/0.
    const isOn = (value: unknown) => value === true || value === 1 || value === "1" || value === "true";
    const norm = (key: string, value: unknown) => key === "restricted" ? isOn(value) : String(value ?? "").trim();
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const [key, value] of Object.entries(body.metadata || {})) {
      if (internalKeys.has(key)) continue;
      if (norm(key, before[key]) !== norm(key, value)) changes[key] = { from: before[key] ?? null, to: value ?? null };
    }
    if (Object.keys(changes).length) await audit("metadata_update", { changes });
  }
  if (body.status !== undefined && body.status !== existing.status) await audit(body.status === "active" ? "activate" : "deactivate", {});
  if (body.clientGroupId !== undefined && clientGroupId !== existing.clientGroupId) await audit("client_group_update", { fromGroupId: existing.clientGroupId, toGroupId: clientGroupId });
  if ((body.folderId !== undefined && folderId !== existing.folderId) || (body.gdriveFolderId !== undefined && gdriveFolderId !== existing.gdriveFolderId)) {
    await audit("folder_link", { folderId: folderId || gdriveFolderId || null });
  }
  return updated;
});
