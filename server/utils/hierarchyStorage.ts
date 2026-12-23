import { and, eq, isNull } from "drizzle-orm";
import { files, orgHierarchyNodes } from "~~/server/database/schema";
import { ensurePath } from "~~/server/utils/db";
import { useDrizzle } from "~~/server/utils/drizzle";
import { createGDriveFolder } from "~~/server/utils/gdrive";
import { getGDriveUploadAccess } from "~~/server/utils/gdrive-access";

export type HierarchyStorageParent = {
  folderId?: string | null;
  gdriveFolderId?: string | null;
};

export async function createHierarchyStorageFolder(
  user: any,
  name: string,
  parent?: HierarchyStorageParent | null,
): Promise<{ folderId: string | null; gdriveFolderId: string | null }> {
  if (/[\\/\u0000-\u001f]/.test(name) || name === "." || name === "..") {
    throw createError({ status: 400, message: "Hierarchy names cannot contain path separators or control characters." });
  }

  if (user.orgType === "gdrive") {
    if (parent?.folderId) {
      throw createError({ status: 409, message: "The parent hierarchy node is linked to local storage, not Google Drive." });
    }
    const access = await getGDriveUploadAccess(user);
    const parentId = parent?.gdriveFolderId || access.connection.folderId || "root";
    const created = await createGDriveFolder(access.token, parentId, name);
    return { folderId: null, gdriveFolderId: created.id };
  }

  if (parent?.gdriveFolderId) {
    throw createError({ status: 409, message: "The parent hierarchy node is linked to Google Drive, not local storage." });
  }

  let parentPath = "org";
  if (parent?.folderId) {
    const [parentFolder] = await useDrizzle().select({ path: files.path }).from(files).where(and(
      eq(files.id, parent.folderId),
      eq(files.organizationId, user.organizationId || "org_default"),
      eq(files.type, "folder"),
      isNull(files.deletedAt),
    )).limit(1);
    if (!parentFolder) throw createError({ status: 409, message: "The parent hierarchy storage folder is unavailable." });
    parentPath = parentFolder.path;
  }

  const created = await ensurePath("org", `${parentPath}/${name}`, user.id);
  return { folderId: created.id, gdriveFolderId: null };
}

export async function ensureHierarchyStorageForNode(user: any, nodeId: string, organizationId: string, visited = new Set<string>()) {
  if (visited.has(nodeId)) throw createError({ status: 409, message: "The hierarchy contains a parent cycle." });
  visited.add(nodeId);
  const [node] = await useDrizzle().select().from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.id, nodeId), eq(orgHierarchyNodes.organizationId, organizationId),
  )).limit(1);
  if (!node) throw createError({ status: 404, message: "Hierarchy parent not found." });

  const isDrive = user.orgType === "gdrive";
  if (isDrive && node.gdriveFolderId) return { folderId: null, gdriveFolderId: node.gdriveFolderId };
  if (!isDrive && node.folderId) {
    const [localFolder] = await useDrizzle().select({ id: files.id }).from(files).where(and(
      eq(files.id, node.folderId), eq(files.organizationId, organizationId),
      eq(files.type, "folder"), isNull(files.deletedAt),
    )).limit(1);
    if (localFolder) return { folderId: node.folderId, gdriveFolderId: null };
  }

  const parent = node.parentId ? await ensureHierarchyStorageForNode(user, node.parentId, organizationId, visited) : null;
  const storageFolder = await createHierarchyStorageFolder(user, node.name, parent);
  await useDrizzle().update(orgHierarchyNodes).set({ ...storageFolder, updatedAt: new Date() }).where(and(
    eq(orgHierarchyNodes.id, node.id), eq(orgHierarchyNodes.organizationId, organizationId),
  ));
  return storageFolder;
}

export async function getHierarchyStorageParent(user: any, parentId: string | null, organizationId: string) {
  if (!parentId) return null;
  return ensureHierarchyStorageForNode(user, parentId, organizationId);
}
