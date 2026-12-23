import { and, eq, isNull } from "drizzle-orm";
import { files } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { getVersionDriveAccess } from "~~/server/utils/gdriveVersionAccess";
import { requireFileDepartmentAccess, requireFilePermission } from "~~/server/utils/permission";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

export default defineEventHandler(async (event) => {
  const user = await requireFilePermission(event, "canUpload");
  const id = getRouterParam(event, "id")!;
  const revisionId = getRouterParam(event, "revisionId")!;
  const orgId = user.organizationId || "org_default";
  await requireFileDepartmentAccess(user, id);
  const [file] = await useDrizzle().select().from(files).where(and(eq(files.id, id), eq(files.organizationId, orgId), isNull(files.deletedAt))).limit(1);
  if (!file || file.type === "folder") throw createError({ status: 404, message: "File not found." });
  const { token } = await getVersionDriveAccess(user);
  const oldResponse = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}/revisions/${encodeURIComponent(revisionId)}?alt=media`, { headers: { Authorization: `Bearer ${token}` } });
  if (!oldResponse.ok || !oldResponse.body) throw createError({ status: oldResponse.status || 502, message: "Google Drive could not retrieve this revision. Native Google documents may not support revision restore through this endpoint." });
  const revisionBytes = Buffer.from(await oldResponse.arrayBuffer());
  const restoreResponse = await fetch(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(id)}?uploadType=media`, { method: "PATCH", headers: { Authorization: `Bearer ${token}`, "Content-Type": file.contentType }, body: revisionBytes });
  if (!restoreResponse.ok) throw createError({ status: restoreResponse.status, message: "Google Drive could not restore this revision." });
  const nextVersion = (file.version || 1) + 1;
  const [updated] = await useDrizzle().update(files).set({ version: nextVersion, updatedAt: new Date() }).where(and(eq(files.id, id), eq(files.organizationId, orgId))).returning();
  await logOrganizationEvent({ organizationId: orgId, actorUserId: user.id, action: "asset_version_restore", resourceType: "file", resourceId: id, resourceName: file.name, details: { revisionId, resultingVersion: nextVersion, storage: "google_drive" } });
  return { file: updated, version: nextVersion };
});
