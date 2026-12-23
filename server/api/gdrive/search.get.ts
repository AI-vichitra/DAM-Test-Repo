import { and, eq } from "drizzle-orm";
import { orgHierarchyNodes, users } from "~~/server/database/schema";
import { requireFilePermission } from "~~/server/utils/permission";
import { authorizeDatasetScope } from "~~/server/utils/hierarchyDataset";
import { getGDriveAccessToken, getGDriveConnection, getAuthorizedGDriveFolder } from "~~/server/utils/gdrive";
import { useDrizzle } from "~~/server/utils/drizzle";
import { getFileType } from "~~/shared/utils/helper";

export default defineEventHandler(async (event) => {
  const user = await requireFilePermission(event, "canView");
  const query = getQuery(event);
  const term = String(query.q || "").trim().slice(0, 200);
  if (!term) return [];
  const orgId = (user as any).organizationId || "org_default";
  const datasetId = await authorizeDatasetScope(orgId, query.datasetId as string | undefined, user.role || "");
  if (!datasetId) throw createError({ status: 400, message: "Google Drive search requires a dataset scope." });

  const db = useDrizzle();
  const [dataset] = await db.select({ folderId: orgHierarchyNodes.gdriveFolderId }).from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.id, datasetId),
    eq(orgHierarchyNodes.organizationId, orgId),
    eq(orgHierarchyNodes.nodeType, "dataset"),
  )).limit(1);
  if (!dataset?.folderId) throw createError({ status: 409, message: "This dataset is not linked to a Google Drive folder." });

  let adminUserId = user.id;
  if (user.role !== "admin") {
    const [admin] = await db.select({ id: users.id }).from(users).where(and(
      eq(users.organizationId, orgId), eq(users.role, "admin"),
    )).limit(1);
    if (admin) adminUserId = admin.id;
  }
  const connection = await getGDriveConnection(adminUserId);
  if (!connection || connection.status !== "approved") throw createError({ status: 403, message: "Google Drive folder hosting is not approved." });
  const token = await getGDriveAccessToken(adminUserId);
  const escapedTerm = term.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const driveQuery = `trashed = false and fullText contains '${escapedTerm}'`;
  const response = await $fetch<{ files?: any[] }>("https://www.googleapis.com/drive/v3/files", {
    headers: { Authorization: `Bearer ${token}` },
    query: {
      q: driveQuery,
      pageSize: 100,
      orderBy: "name",
      fields: "files(id,name,mimeType,size,createdTime,modifiedTime,parents,shortcutDetails)",
    },
  });
  const result = [];
  for (const file of response.files || []) {
    const parentId = file.parents?.[0];
    if (!parentId) continue;
    try {
      await getAuthorizedGDriveFolder(token, parentId, new Set([dataset.folderId]));
    } catch {
      continue;
    }
    const mimeType = file.shortcutDetails?.targetMimeType || file.mimeType;
    result.push({
      id: file.id,
      name: file.name,
      type: mimeType === "application/vnd.google-apps.folder" ? "folder" : getFileType(mimeType),
      contentType: mimeType,
      bucketName: "gdrive",
      storageProvider: "gdrive",
      hierarchyDatasetId: datasetId,
      size: Number(file.size || 0),
      path: parentId,
      parentId,
      createdAt: file.createdTime || null,
      updatedAt: file.modifiedTime || null,
    });
  }
  return result;
});
