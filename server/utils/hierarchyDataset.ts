import { and, eq, inArray, isNull } from "drizzle-orm";
import { files, orgHierarchyNodes } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { getGDriveItem } from "~~/server/utils/gdrive";

/** Resolve the nearest linked dataset while walking up from a storage folder. */
export async function resolveDatasetIdForFolder(orgId: string, parentId: string | null | undefined) {
  if (!parentId || parentId === "root") return null;
  const db = useDrizzle();
  const datasets = await db.select({ id: orgHierarchyNodes.id, folderId: orgHierarchyNodes.folderId })
    .from(orgHierarchyNodes).where(and(
      eq(orgHierarchyNodes.organizationId, orgId),
      eq(orgHierarchyNodes.nodeType, "dataset"),
    ));
  const datasetByFolder = new Map(datasets.filter((item) => item.folderId).map((item) => [item.folderId!, item.id]));
  let currentId: string | null = parentId;
  const visited = new Set<string>();
  while (currentId && currentId !== "root" && !visited.has(currentId)) {
    const datasetId = datasetByFolder.get(currentId);
    if (datasetId) return datasetId;
    visited.add(currentId);
    const [current] = await db.select({ parentId: files.parentId }).from(files).where(and(
      eq(files.id, currentId),
      eq(files.organizationId, orgId),
      eq(files.type, "folder"),
      isNull(files.deletedAt),
    )).limit(1);
    currentId = current?.parentId || null;
  }
  return null;
}

/** Reconcile stored file dataset IDs after an Admin changes a folder link. */
export async function refreshHierarchyDatasetAssignments(orgId: string) {
  const db = useDrizzle();
  const [items, datasets] = await Promise.all([
    db.select({ id: files.id, parentId: files.parentId, type: files.type, datasetId: files.hierarchyDatasetId })
      .from(files).where(and(eq(files.organizationId, orgId), isNull(files.deletedAt))),
    db.select({ id: orgHierarchyNodes.id, folderId: orgHierarchyNodes.folderId })
      .from(orgHierarchyNodes).where(and(
        eq(orgHierarchyNodes.organizationId, orgId),
        eq(orgHierarchyNodes.nodeType, "dataset"),
      )),
  ]);
  const datasetByFolder = new Map(datasets.filter((item) => item.folderId).map((item) => [item.folderId!, item.id]));
  const parentById = new Map(items.map((item) => [item.id, item.parentId]));
  const groups = new Map<string, string[]>();
  for (const item of items) {
    let currentId: string | null = item.type === "folder" ? item.id : item.parentId;
    let datasetId: string | null = null;
    const visited = new Set<string>();
    while (currentId && currentId !== "root" && !visited.has(currentId)) {
      const found = datasetByFolder.get(currentId);
      if (found) { datasetId = found; break; }
      visited.add(currentId);
      currentId = parentById.get(currentId) || null;
    }
    if (datasetId === item.datasetId) continue;
    const groupKey = datasetId || "";
    const ids = groups.get(groupKey) || [];
    ids.push(item.id);
    groups.set(groupKey, ids);
  }
  for (const [datasetId, ids] of groups) {
    await db.update(files).set({ hierarchyDatasetId: datasetId || null }).where(and(
      eq(files.organizationId, orgId),
      inArray(files.id, ids),
    ));
  }
}

/** Ensure a requested upload stays inside the folder linked to its dataset. */
export async function validateDatasetUploadTarget(orgId: string, datasetId: string | null, parentId: string, storageProvider: "local" | "gdrive" = "local", accessToken?: string) {
  if (!datasetId) return;
  const db = useDrizzle();
  const [dataset] = await db.select({ id: orgHierarchyNodes.id, folderId: orgHierarchyNodes.folderId, gdriveFolderId: orgHierarchyNodes.gdriveFolderId, status: orgHierarchyNodes.status })
    .from(orgHierarchyNodes).where(and(
      eq(orgHierarchyNodes.id, datasetId),
      eq(orgHierarchyNodes.organizationId, orgId),
      eq(orgHierarchyNodes.nodeType, "dataset"),
    )).limit(1);
  if (!dataset) throw createError({ status: 404, message: "Dataset not found in this organization." });
  if (dataset.status !== "active") throw createError({ status: 409, message: "Uploads are disabled for this inactive dataset." });
  const datasetFolderId = storageProvider === "gdrive" ? dataset.gdriveFolderId : dataset.folderId;
  if (!datasetFolderId) throw createError({ status: 409, message: `This dataset has no ${storageProvider === "gdrive" ? "Google Drive" : "local storage"} folder linked.` });

  if (storageProvider === "gdrive") {
    if (!accessToken) throw createError({ status: 500, message: "Google Drive authorization is unavailable." });
    let currentId: string | undefined = parentId;
    const visited = new Set<string>();
    while (currentId && currentId !== "root" && !visited.has(currentId)) {
      if (currentId === datasetFolderId) return;
      visited.add(currentId);
      const item = await getGDriveItem(accessToken, currentId);
      currentId = item.parents?.[0];
    }
    throw createError({ status: 403, message: "The upload destination is outside this dataset's linked Google Drive folder." });
  }

  let currentId: string | null = parentId;
  const visited = new Set<string>();
  while (currentId && currentId !== "root" && !visited.has(currentId)) {
    if (currentId === datasetFolderId) return;
    visited.add(currentId);
    const [current] = await db.select({ parentId: files.parentId }).from(files).where(and(
      eq(files.id, currentId),
      eq(files.organizationId, orgId),
      eq(files.type, "folder"),
      isNull(files.deletedAt),
    )).limit(1);
    currentId = current?.parentId || null;
  }
  throw createError({ status: 403, message: "The upload destination is outside this dataset's linked folder." });
}

export async function authorizeDatasetScope(orgId: string, datasetId: string | null | undefined, role: string) {
  const normalizedId = String(datasetId || "").trim();
  if (!normalizedId) return null;
  if (role !== "admin" && role !== "superadmin") {
    throw createError({ status: 403, message: "Dataset-scoped browsing is available to organization admins." });
  }
  const [dataset] = await useDrizzle().select({ id: orgHierarchyNodes.id, status: orgHierarchyNodes.status }).from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.id, normalizedId),
    eq(orgHierarchyNodes.organizationId, orgId),
    eq(orgHierarchyNodes.nodeType, "dataset"),
  )).limit(1);
  if (!dataset) throw createError({ status: 404, message: "Dataset not found in this organization." });
  if (dataset.status !== "active") throw createError({ status: 409, message: "This dataset is inactive." });
  return dataset.id;
}
