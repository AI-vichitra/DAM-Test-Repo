import { eq, isNotNull, and } from "drizzle-orm";
import { organizationAuditLogs, users } from "~~/server/database/schema";
import { requireMinRole } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";

/** People who appear in the activity log, for the "Who" filter. */
export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const organizationId = (user as any).organizationId || "org_default";
  const rows = await useDrizzle().selectDistinct({ id: users.id, name: users.name, email: users.email })
    .from(organizationAuditLogs).innerJoin(users, eq(users.id, organizationAuditLogs.actorUserId))
    .where(and(eq(organizationAuditLogs.organizationId, organizationId), isNotNull(organizationAuditLogs.actorUserId)));
  return rows.map((row) => ({ id: row.id, name: row.name || row.email })).sort((a, b) => a.name.localeCompare(b.name));
});
