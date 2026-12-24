import { and, eq, inArray, isNull } from "drizzle-orm";
import { files, orgHierarchyNodes } from "~~/server/database/schema";
import { renameItem } from "~~/server/utils/db";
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

/** Rename exact hierarchy-name tokens in DAM-generated asset names under a renamed node. */
export async function renameHierarchyGeneratedAssetNames(orgId: string, nodeId: string, oldName: string, newName: string) {
  const db = useDrizzle();
  const nodes = await db.select({ id: orgHierarchyNodes.id, parentId: orgHierarchyNodes.parentId, nodeType: orgHierarchyNodes.nodeType })
    .from(orgHierarchyNodes).where(eq(orgHierarchyNodes.organizationId, orgId));
  const descendants = new Set([nodeId]);
  for (let changed = true; changed;) {
    changed = false;
    for (const node of nodes) if (node.parentId && descendants.has(node.parentId) && !descendants.has(node.id)) { descendants.add(node.id); changed = true; }
  }
  const datasetIds = nodes.filter((node) => node.nodeType === "dataset" && descendants.has(node.id)).map((node) => node.id);
  if (!datasetIds.length) return { renamed: 0, skipped: 0 };
  const entries = await db.select({ id: files.id, bucketName: files.bucketName, parentId: files.parentId, name: files.name, type: files.type, hierarchyDatasetId: files.hierarchyDatasetId })
    .from(files).where(and(eq(files.organizationId, orgId), inArray(files.hierarchyDatasetId, datasetIds), isNull(files.deletedAt)));
  const sourceTokens = oldName.trim().replace(/[-\s]+/g, "_").split("_").filter(Boolean);
  const targetTokens = newName.trim().replace(/[-\s]+/g, "_").split("_").filter(Boolean);
  if (!sourceTokens.length || !targetTokens.length) return { renamed: 0, skipped: 0 };
  const candidates: Array<{ id: string; bucketName: string; parentId: string; name: string; nextName: string }> = [];
  for (const file of entries) {
    if (file.type !== "file") continue;
    const dot = file.name.lastIndexOf(".");
    const stem = dot > 0 ? file.name.slice(0, dot) : file.name;
    const ext = dot > 0 ? file.name.slice(dot) : "";
    const tokens = stem.split("_");
    let replaced = false;
    for (let index = 0; index <= tokens.length - sourceTokens.length; index++) {
      if (sourceTokens.every((token, offset) => tokens[index + offset]?.toLocaleLowerCase() === token.toLocaleLowerCase())) {
        tokens.splice(index, sourceTokens.length, ...targetTokens);
        replaced = true;
        break;
      }
    }
    if (replaced) candidates.push({ id: file.id, bucketName: file.bucketName, parentId: file.parentId, name: file.name, nextName: `${tokens.join("_")}${ext}` });
  }
  const occupied = new Set(entries.filter((file) => file.type !== "folder").map((file) => `${file.parentId}\0${file.name.toLocaleLowerCase()}`));
  for (const candidate of candidates) {
    const key = `${candidate.parentId}\0${candidate.nextName.toLocaleLowerCase()}`;
    if (occupied.has(key) && candidate.nextName.toLocaleLowerCase() !== candidate.name.toLocaleLowerCase()) {
      throw createError({ status: 409, message: `Renaming '${oldName}' would create a file-name conflict for '${candidate.nextName}'. Resolve the conflict and retry.` });
    }
    occupied.delete(`${candidate.parentId}\0${candidate.name.toLocaleLowerCase()}`);
    occupied.add(key);
  }
  for (const candidate of candidates) await renameItem(candidate.bucketName, candidate.id, candidate.nextName, orgId);
  return { renamed: candidates.length, skipped: 0 };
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
