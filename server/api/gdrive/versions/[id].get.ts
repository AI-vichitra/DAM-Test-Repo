import { and, eq, isNull } from "drizzle-orm";
import { files, gdriveVersionNotes } from "~~/server/database/schema";
import { getVersionDriveAccess } from "~~/server/utils/gdriveVersionAccess";
import { requireFileDepartmentAccess, requireFilePermission } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";

export default defineEventHandler(async (event) => {
  const user = await requireFilePermission(event, "canView");
  const id = getRouterParam(event, "id")!;
  const orgId = user.organizationId || "org_default";
  await requireFileDepartmentAccess(user, id);
  const [file] = await useDrizzle().select().from(files).where(and(eq(files.id, id), eq(files.organizationId, orgId), isNull(files.deletedAt))).limit(1);
  if (!file || file.type === "folder") throw createError({ status: 404, message: "File not found." });
  const { token } = await getVersionDriveAccess(user);
  const result = await $fetch<{ revisions?: Array<{ id: string; modifiedTime?: string; size?: string; mimeType?: string; keepForever?: boolean }> }>(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}/revisions`, { headers: { Authorization: `Bearer ${token}` }, query: { fields: "revisions(id,modifiedTime,size,mimeType,keepForever)" }, timeout: 20000 });
  const revisionNotes = await useDrizzle().select({ revisionId: gdriveVersionNotes.revisionId, note: gdriveVersionNotes.note }).from(gdriveVersionNotes).where(and(eq(gdriveVersionNotes.organizationId, orgId), eq(gdriveVersionNotes.fileId, id)));
  const notes = new Map(revisionNotes.map((row) => [row.revisionId, row.note]));
  return (result.revisions || []).sort((a, b) => String(b.modifiedTime || "").localeCompare(String(a.modifiedTime || ""))).map((revision, index) => ({ id: revision.id, version: result.revisions!.length - index, size: Number(revision.size || file.size), contentType: revision.mimeType || file.contentType, createdAt: revision.modifiedTime || file.updatedAt, current: index === 0, fileName: file.name, note: notes.get(revision.id), remote: true }));
});
