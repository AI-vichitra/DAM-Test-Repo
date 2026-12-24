import { and, eq, isNull } from "drizzle-orm";
import { files } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { ensureFile, getAllUsers, getFile, getFilesRecursive, getFolder, getItemById, getUser } from "~~/server/utils/db";
import { requireFileDepartmentAccess, verifyBucket } from "~~/server/utils/permission";
import { resolveDatasetIdForFolder } from "~~/server/utils/hierarchyDataset";
import { planMoveRenames, readablePath } from "~~/server/utils/moveNaming";
import { assertNotStructureFolders, requireStructuredDestination } from "~~/server/utils/hierarchyWorkspace";

export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canRename");
  const body = await readBody<{ fileId?: string; parentId?: string }>(event);
  if (!body.fileId || !body.parentId) throw createError({ status: 400, message: "File and destination folder are required." });
  const organizationId = (user as any).organizationId || "org_default";
  const source = (await getItemById(body.fileId, organizationId)) || (await getFolder(body.fileId, organizationId));
  if (!source || source.bucketName !== bucket.name) throw createError({ status: 404, message: "File not found." });
  await requireFileDepartmentAccess(user, body.fileId);
  if (body.parentId !== "root" && !body.parentId.startsWith("dept_")) {
    await ensureFile(bucket.name, body.parentId, organizationId);
    await requireFileDepartmentAccess(user, body.parentId);
  }
  const destination = body.parentId === "root" ? null : await getFolder(body.parentId, organizationId);
  if (body.parentId !== "root" && (!destination || destination.type !== "folder")) {
    throw createError({ status: 400, message: "Destination must be an active folder." });
  }

  // The same structure rules as the move itself, so the dialog never offers a move that will fail.
  let blocked: string | null = null;
  try {
    await assertNotStructureFolders(user, organizationId, [body.fileId], "move");
    await requireStructuredDestination(user, organizationId, body.parentId, "move");
  } catch (error: any) {
    blocked = error?.data?.message || error?.message || "This item cannot be moved here.";
  }

  const affectedIds = await getFilesRecursive(bucket.name, [body.fileId], organizationId);
  const cycle = source.type === "folder" && affectedIds.includes(body.parentId);
  const renames = cycle || blocked ? [] : await planMoveRenames(organizationId, bucket.name, source as any, body.parentId);
  const finalName = renames.find((rename) => rename.id === source.id)?.newName || source.name;
  const targetPath = destination?.path ? `${destination.path}/${finalName}` : `${bucket.name}/${finalName}`;
  const found = await getFile(bucket.name, targetPath, undefined, organizationId);
  const conflict = found && found.id !== source.id ? found : null;
  const sourceParent = source.parentId && source.parentId !== "root" ? await getFolder(source.parentId, organizationId) : null;
  const targetDatasetId = await resolveDatasetIdForFolder(organizationId, body.parentId);
  const rows = affectedIds.length ? await useDrizzle().select({ id: files.id, hierarchyDatasetId: files.hierarchyDatasetId })
    .from(files).where(and(eq(files.organizationId, organizationId), isNull(files.deletedAt))) : [];
  const datasetChanges = rows.filter((row) => affectedIds.includes(row.id) && row.hierarchyDatasetId !== targetDatasetId).length;
  const sourceDepartmentId = await getFileDepartmentId(body.fileId, organizationId);
  const targetDepartmentId = body.parentId === "root" ? null : await getFileDepartmentId(body.parentId, organizationId);
  const activeRows = (await getAllUsers(organizationId)).filter((member: any) => member.approvalStatus === "active" && member.status === "active");
  const activeUsers = (await Promise.all(activeRows.map((member: any) => getUser(member.id)))).filter(Boolean) as any[];
  const hasAccess = (member: any, departmentId: string | null) => member.role === "admin" || !departmentId || (member.accessibleDepartmentIds || []).includes(departmentId);
  const gainingUsers = activeUsers.filter((member: any) => !hasAccess(member, sourceDepartmentId) && hasAccess(member, targetDepartmentId));
  const losingUsers = activeUsers.filter((member: any) => hasAccess(member, sourceDepartmentId) && !hasAccess(member, targetDepartmentId));
  const warnings = [
    ...(blocked ? [blocked] : []),
    ...(cycle ? ["A folder cannot be moved inside itself or one of its descendants."] : []),
    ...(conflict ? [`An item named “${finalName}” already exists at the destination.`] : []),
    ...(datasetChanges ? [`${datasetChanges === 1 ? "1 item moves" : `${datasetChanges} items move`} into another data set.`] : []),
  ];
  if (gainingUsers.length || losingUsers.length) warnings.push(`${gainingUsers.length} user(s) would gain and ${losingUsers.length} user(s) would lose department access.`);
  return {
    canMove: !blocked && !cycle && !conflict,
    targetPath,
    from: readablePath(sourceParent?.path),
    to: readablePath(destination?.path),
    finalName,
    renamedCount: renames.length,
    renames: renames.slice(0, 20).map(({ oldName, newName }) => ({ oldName, newName })),
    itemCount: affectedIds.length,
    conflict: conflict ? { id: conflict.id, name: conflict.name } : null,
    datasetChanges,
    accessImpact: {
      gainingCount: gainingUsers.length,
      losingCount: losingUsers.length,
      ...(user.role === "admin" ? { gainingUsers: gainingUsers.map((member: any) => ({ id: member.id, name: member.name, email: member.email })), losingUsers: losingUsers.map((member: any) => ({ id: member.id, name: member.name, email: member.email })) } : {}),
    },
    warnings,
  };
});
