import { eq } from "drizzle-orm";
import { organizations } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { requireMinRole } from "~~/server/utils/permission";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";
import { getOrgFileSettings, MAX_ALLOWED_UPLOAD_BYTES } from "~~/server/utils/orgFileSettings";

/** Admin: set trash retention (days, 0 = keep forever) and maximum upload size (bytes). */
export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const organizationId = (user as any).organizationId || "org_default";
  const body = await readBody<{ trashRetentionDays?: number; maxUploadBytes?: number }>(event);
  const changes: Record<string, number> = {};
  if (body.trashRetentionDays !== undefined) {
    const days = Math.round(Number(body.trashRetentionDays));
    if (!Number.isFinite(days) || days < 0 || days > 3650) throw createError({ status: 400, message: "Trash retention must be between 0 and 3650 days." });
    changes.trashRetentionDays = days;
  }
  if (body.maxUploadBytes !== undefined) {
    const bytes = Math.round(Number(body.maxUploadBytes));
    if (!Number.isFinite(bytes) || bytes < 1024 * 1024 || bytes > MAX_ALLOWED_UPLOAD_BYTES) throw createError({ status: 400, message: "Maximum upload size must be between 1 MB and 50 GB." });
    changes.maxUploadBytes = bytes;
  }
  if (!Object.keys(changes).length) throw createError({ status: 400, message: "Nothing to update." });
  await useDrizzle().update(organizations).set({ ...changes, updatedAt: new Date() }).where(eq(organizations.id, organizationId));
  await logOrganizationEvent({ organizationId, actorUserId: user.id, action: "org_file_settings_update", resourceType: "organization", resourceId: organizationId, details: changes });
  return getOrgFileSettings(organizationId);
});
