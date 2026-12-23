import { requireFilePermission } from "~~/server/utils/permission";
import { getGDriveAccessToken, listGDriveFolder, getGDriveConnection } from "~~/server/utils/gdrive";
import { getFiles, getGDriveRules, getOrgDepartments } from "~~/server/utils/db";
import { useDrizzle } from "~~/server/utils/drizzle";
import { users } from "~~/server/database/schema";
import { eq, and } from "drizzle-orm";
import { getFileType } from "~~/shared/utils/helper";
import { mergeGDriveListing } from "~~/shared/utils/gdrive-listing";
import { processFileDuplicates } from "~~/shared/utils/file-collision";
import { authorizeDatasetScope } from "~~/server/utils/hierarchyDataset";
import { orgHierarchyNodes } from "~~/server/database/schema";
import { getAuthorizedGDriveFolder } from "~~/server/utils/gdrive";

export default defineEventHandler(async (event) => {
  const user = await requireFilePermission(event, "canView");
  const { id } = getRouterParams(event);
  const orgId = (user as any).organizationId;
  const db = useDrizzle();
  const localFilesPromise = getFiles(event, user.id);

  // Find the admin of this organization to get their Google Drive connection credentials
  let adminUserId = user.id;
  if (user.role !== "admin" && orgId) {
    const [orgAdmin] = await db
      .select()
      .from(users)
      .where(and(eq(users.organizationId, orgId), eq(users.role, "admin")));
    if (orgAdmin) {
      adminUserId = orgAdmin.id;
    }
  }

  const connection = await getGDriveConnection(adminUserId);
  if (!connection || connection.status !== "approved") {
    throw createError({ status: 403, message: "Google Drive folder hosting is not approved." });
  }

  const token = await getGDriveAccessToken(adminUserId);
  const targetId = id === "root" ? connection.folderId : id;
  const query = getQuery(event);
  const datasetId = await authorizeDatasetScope(orgId || "org_default", query.datasetId as string | undefined, user.role || "");

  // Guard: reject invalid/empty folder IDs before hitting the GDrive API
  if (!targetId || targetId === "." || targetId === ".." || targetId.startsWith(".")) {
    throw createError({ status: 400, message: `Invalid GDrive folder ID: "${targetId}". Please check your GDrive connection settings.` });
  }

  let datasetFolderId: string | null = null;
  if (datasetId) {
    const [dataset] = await db.select({ gdriveFolderId: orgHierarchyNodes.gdriveFolderId }).from(orgHierarchyNodes).where(and(
      eq(orgHierarchyNodes.id, datasetId),
      eq(orgHierarchyNodes.organizationId, orgId || "org_default"),
      eq(orgHierarchyNodes.nodeType, "dataset"),
    )).limit(1);
    if (!dataset?.gdriveFolderId) {
      throw createError({ status: 409, message: "This dataset is not linked to a Google Drive folder." });
    }
    datasetFolderId = dataset.gdriveFolderId;
    await getAuthorizedGDriveFolder(token, targetId, new Set([datasetFolderId]));
  }

  let rawFiles: Awaited<ReturnType<typeof listGDriveFolder>> = [];
  let driveWarning: string | null = null;
  try {
    rawFiles = await listGDriveFolder(token, targetId);
  } catch (error: any) {
    driveWarning = error?.message || "Google Drive is temporarily unavailable.";
    console.warn(`Google Drive listing failed for ${targetId}; showing local DAM files instead.`, driveWarning);
  }


  // Department-first visibility: a user sees their home department plus grants.
  if (orgId && orgId !== "org_default" && user.role !== "admin") {
    const departments = await getOrgDepartments(orgId);
    const accessibleIds = new Set((user as any).accessibleDepartmentIds || []);
    const requestedDepartment = departments.find((department) => department.gdriveFolderId === targetId);
    if (requestedDepartment && !accessibleIds.has(requestedDepartment.id)) {
      throw createError({ status: 403, message: "You do not have access to this department." });
    }

    if (id === "root") {
      const accessibleDepartments = departments.filter((department) => accessibleIds.has(department.id));
      const accessibleFolderIds = new Set(accessibleDepartments.map((department) => department.gdriveFolderId).filter(Boolean));
      const accessibleNames = new Set(accessibleDepartments.map((department) => department.name.toLowerCase()));
      rawFiles = rawFiles.filter((file) =>
        file.mimeType === "application/vnd.google-apps.folder" &&
        (accessibleFolderIds.has(file.id) || accessibleNames.has(file.name.toLowerCase()))
      );
    }
  }
  const data = rawFiles.map((file) => {
    const effectiveMimeType = file.shortcutDetails?.targetMimeType || file.mimeType;
    const isFolder = effectiveMimeType === "application/vnd.google-apps.folder";
    return {
      id: file.id,
      name: file.name,
      type: isFolder ? "folder" : getFileType(effectiveMimeType),
      contentType: effectiveMimeType,
      duplicateOfId: file.shortcutDetails?.targetId,
      bucketName: "gdrive",
      storageProvider: "gdrive" as const,
      hierarchyDatasetId: datasetId,
      size: file.size ? parseInt(file.size, 10) : 0,
      path: file.id,
      visibility: "private",
      sharedCount: 0,
      count: 0,
      dimensions: null,
      preview: null,
      createdAt: file.createdTime ? new Date(file.createdTime) : new Date(),
      updatedAt: file.modifiedTime ? new Date(file.modifiedTime) : new Date(),
    };
  });

  const localFiles = await localFilesPromise;
  const localData = (localFiles?.data || []).map((file) => ({
    ...file,
    storageProvider: "local" as const,
  }));
  let combinedData: any[] = mergeGDriveListing({
    driveFiles: data,
    localFiles: localData,
    driveAvailable: !driveWarning,
  });
  const typeFilter = String(query["filters[contentType]"] || "");
  const visibilityFilter = String(query["filters[visibility]"] || "");
  const sharedFilter = String(query["filters[shared]"] || "");

  if (typeFilter) combinedData = combinedData.filter((file) => file.type === typeFilter);
  if (visibilityFilter) combinedData = combinedData.filter((file) => file.visibility === visibilityFilter);
  if (sharedFilter === "yes") combinedData = combinedData.filter((file) => Number(file.sharedCount) > 0);
  if (sharedFilter === "no") combinedData = combinedData.filter((file) => Number(file.sharedCount) === 0);
  const hasTagFilter = typeof query["filters[tags]"] === "string" && String(query["filters[tags]"]).trim().length > 0;
  const hasMetadataFilter = Object.keys(query).some((key) => key.startsWith("filters[meta]["));
  if (hasTagFilter || hasMetadataFilter) {
    combinedData = combinedData.filter((file) => file.storageProvider !== "gdrive");
  }

  const sortBy = ["name", "createdAt", "updatedAt", "size"].includes(String(query.sortBy))
    ? String(query.sortBy)
    : "name";
  const direction = query.order === "desc" ? -1 : 1;
  const isFolder = (item: any) =>
    Boolean(item && (item.type === "folder" || item.type === "directory" || item.contentType === "folder" || item.mimeType === "application/vnd.google-apps.folder"));

  combinedData.sort((left, right) => {
    const leftIsFolder = isFolder(left) ? 0 : 1;
    const rightIsFolder = isFolder(right) ? 0 : 1;
    if (leftIsFolder !== rightIsFolder) {
      return leftIsFolder - rightIsFolder;
    }
    if (sortBy === "name") {
      return String(left.name || "").localeCompare(String(right.name || ""), undefined, { sensitivity: "base", numeric: true }) * direction;
    }
    if (sortBy === "size") {
      return (Number(left.size || 0) - Number(right.size || 0)) * direction;
    }
    return (new Date(left[sortBy] || left.createdAt || 0).getTime() - new Date(right[sortBy] || right.createdAt || 0).getTime()) * direction;
  });

  const processedData = processFileDuplicates(combinedData, sortBy, (query.order as string) || "desc");
  return {
    data: processedData,
    nextPage: localFiles?.nextPage ?? null,
    warning: driveWarning,
  };
});
