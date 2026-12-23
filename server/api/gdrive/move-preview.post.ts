import { and, eq } from "drizzle-orm";
import { files, orgHierarchyNodes } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { requireFilePermission } from "~~/server/utils/permission";
import { getGDriveUploadAccess } from "~~/server/utils/gdrive-access";
import { isGDriveDescendant, listGDriveTree } from "~~/server/utils/gdrive";

export default defineEventHandler(async (event) => {
  const user = await requireFilePermission(event, "canRename");
  const body = await readBody<{ fileId?: string; targetFolderId?: string }>(event);
  if (!body.fileId || !body.targetFolderId) throw createError({ status: 400, message: "A source and destination folder are required." });
  if (body.fileId === body.targetFolderId) return { canMove: false, itemCount: 1, targetPath: "", warnings: ["A folder cannot be moved into itself."], conflict: null };
  const access = await getGDriveUploadAccess(user);
  const headers = { Authorization: `Bearer ${access.token}` };
  const getDriveFile = (id: string) => $fetch<any>(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id,name,mimeType,parents,trashed`, { headers });
  let source: any; let target: any;
  try { [source, target] = await Promise.all([getDriveFile(body.fileId), getDriveFile(body.targetFolderId)]); }
  catch { throw createError({ status: 404, message: "The Google Drive source or destination could not be found." }); }
  if (source.trashed || target.trashed || target.mimeType !== "application/vnd.google-apps.folder") throw createError({ status: 400, message: "Choose an active Google Drive folder as the destination." });
  let cursor = target; let cycle = false; const visited = new Set<string>();
  while (!visited.has(cursor.id)) {
    if (cursor.id === source.id) { cycle = true; break; }
    visited.add(cursor.id);
    if (!cursor.parents?.length) break;
    try { cursor = await getDriveFile(cursor.parents[0]); } catch { break; }
  }
  const organizationId = (user as any).organizationId || "org_default";
  const datasets = await useDrizzle().select({ id: orgHierarchyNodes.id, name: orgHierarchyNodes.name, gdriveFolderId: orgHierarchyNodes.gdriveFolderId }).from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.organizationId, organizationId), eq(orgHierarchyNodes.nodeType, "dataset"), eq(orgHierarchyNodes.status, "active"),
  ));
  const resolveDataset = async (itemId: string) => {
    for (const dataset of datasets) if (dataset.gdriveFolderId && await isGDriveDescendant(access.token, itemId, dataset.gdriveFolderId)) return dataset;
    return null;
  };
  const [sourceDataset, targetDataset] = await Promise.all([resolveDataset(source.id), resolveDataset(target.id)]);
  const datasetChanges = sourceDataset?.id !== targetDataset?.id && (!!sourceDataset || !!targetDataset);
  const conflictResult = await $fetch<any>("https://www.googleapis.com/drive/v3/files", { headers, query: { q: `'${body.targetFolderId}' in parents and name = '${String(source.name).replace(/'/g, "\\'")}' and trashed = false`, fields: "files(id,name,mimeType)", pageSize: 2 } }).catch(() => ({ files: [] }));
  const descendants = source.mimeType === "application/vnd.google-apps.folder" ? await listGDriveTree(access.token, source.id, 5000) : [];
  const itemCount = source.mimeType === "application/vnd.google-apps.folder" ? descendants.length + 1 : 1;
  const warnings = [
    ...(cycle ? ["A folder cannot be moved inside itself or one of its descendants."] : []),
    ...(datasetChanges ? [`The move changes dataset scope${sourceDataset ? ` from ${sourceDataset.name}` : " from outside a dataset"}${targetDataset ? ` to ${targetDataset.name}` : " to outside a dataset"}.` ] : []),
    ...(conflictResult.files?.length ? ["A destination item with the same name already exists."] : []),
    ...(itemCount >= 5000 ? ["The folder contains at least 5,000 items; the preview count is capped."] : []),
  ];
  return { canMove: !cycle && !conflictResult.files?.length, itemCount, targetPath: target.name || "Google Drive folder", sourceDataset: sourceDataset ? { id: sourceDataset.id, name: sourceDataset.name } : null, targetDataset: targetDataset ? { id: targetDataset.id, name: targetDataset.name } : null, accessImpact: { userCountsAvailable: false, reason: "Root's user access is department-based; Google Drive folders are not mapped to departments for per-user impact calculation." }, warnings, conflict: conflictResult.files?.[0] || null };
});
