import { and, desc, eq } from "drizzle-orm";
import { organizationAuditLogs, users } from "~~/server/database/schema";
import { requireMinRole } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const organizationId = (user as any).organizationId || "org_default";
  const query = getQuery(event);
  const limit = Math.min(500, Math.max(1, Number(query.limit) || 200));
  const filters = [eq(organizationAuditLogs.organizationId, organizationId)];
  if (typeof query.action === "string" && query.action.trim()) filters.push(eq(organizationAuditLogs.action, query.action.trim()) as any);
  if (typeof query.resourceType === "string" && query.resourceType.trim()) filters.push(eq(organizationAuditLogs.resourceType, query.resourceType.trim()) as any);
  const rows = await useDrizzle().select({
    id: organizationAuditLogs.id, action: organizationAuditLogs.action, resourceType: organizationAuditLogs.resourceType,
    resourceId: organizationAuditLogs.resourceId, resourceName: organizationAuditLogs.resourceName,
    details: organizationAuditLogs.details, createdAt: organizationAuditLogs.createdAt,
    actorName: users.name, actorEmail: users.email,
  }).from(organizationAuditLogs).leftJoin(users, eq(users.id, organizationAuditLogs.actorUserId))
    .where(and(...filters)).orderBy(desc(organizationAuditLogs.createdAt)).limit(limit);
  return rows;
});
