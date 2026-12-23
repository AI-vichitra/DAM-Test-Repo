import { and, eq, isNull } from "drizzle-orm";
import { files, orgHierarchyNodes } from "~~/server/database/schema";
import { requireMinRole } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { refreshHierarchyDatasetAssignments } from "~~/server/utils/hierarchyDataset";
import { getGDriveUploadAccess } from "~~/server/utils/gdrive-access";
import { getAuthorizedGDriveFolder } from "~~/server/utils/gdrive";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const orgId = (user as any).organizationId || "org_default";
  const id = getRouterParam(event, "id");
  const db = useDrizzle();
  const [node] = await db.select().from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.id, id!),
    eq(orgHierarchyNodes.organizationId, orgId),
    eq(orgHierarchyNodes.nodeType, "dataset"),
  )).limit(1);
  if (!node) throw createError({ status: 404, message: "Dataset not found." });
  if (node.status !== "active") throw createError({ status: 409, message: "This dataset is inactive." });
  let folder: { id: string; name: string; bucketName: string; storageProvider: "local" | "gdrive" } | undefined;
  if (node.gdriveFolderId) {
    const driveAccess = await getGDriveUploadAccess(user);
    const driveFolder = await getAuthorizedGDriveFolder(driveAccess.token, node.gdriveFolderId, driveAccess.allowedRootIds);
    folder = { id: driveFolder.id, name: driveFolder.name, bucketName: "org", storageProvider: "gdrive" };
  } else if (node.folderId) {
    const [localFolder] = await db.select({ id: files.id, name: files.name, bucketName: files.bucketName }).from(files).where(and(
      eq(files.id, node.folderId),
      eq(files.organizationId, orgId),
      eq(files.type, "folder"),
      isNull(files.deletedAt),
    )).limit(1);
    if (localFolder) folder = { ...localFolder, storageProvider: "local" };
  }
  if (!folder) throw createError({ status: 409, message: "The linked storage folder is unavailable. Relink the dataset to an active folder." });

  // Backfill and reconcile existing file rows before the Browse dataset filter is read.
  await refreshHierarchyDatasetAssignments(orgId);

  const ancestors: Array<{ id: string; nodeType: string; name: string }> = [];
  let current: typeof node | undefined = node;
  const visited = new Set<string>();
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    ancestors.unshift({ id: current.id, nodeType: current.nodeType, name: current.name });
    if (!current.parentId) break;
    [current] = await db.select().from(orgHierarchyNodes).where(and(
      eq(orgHierarchyNodes.id, current.parentId),
      eq(orgHierarchyNodes.organizationId, orgId),
    )).limit(1);
  }
  return { ...node, ancestors, folder };
});
