import { and, desc, eq } from "drizzle-orm";
import { organizationAuditLogs, users } from "~~/server/database/schema";
import { requireMinRole } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { describeAuditEvents, matchesCategory } from "~~/server/utils/auditDescribe";

/**
 * Organization activity, newest first. Each event carries a plain `title`
 * and `summary` sentence (who did what, to what, where) for management.
 * Filters: category (structure | files | sharing | collections | settings |
 * views), actorId, and the technical action / resourceType.
 */
export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const organizationId = (user as any).organizationId || "org_default";
  const query = getQuery(event);
  const limit = Math.min(500, Math.max(1, Number(query.limit) || 200));
  const category = typeof query.category === "string" ? query.category.trim() : "";
  const filters = [eq(organizationAuditLogs.organizationId, organizationId)];
  if (typeof query.action === "string" && query.action.trim()) filters.push(eq(organizationAuditLogs.action, query.action.trim()) as any);
  if (typeof query.resourceType === "string" && query.resourceType.trim()) filters.push(eq(organizationAuditLogs.resourceType, query.resourceType.trim()) as any);
  if (typeof query.actorId === "string" && query.actorId.trim()) filters.push(eq(organizationAuditLogs.actorUserId, query.actorId.trim()) as any);
  const rows = await useDrizzle().select({
    id: organizationAuditLogs.id, action: organizationAuditLogs.action, resourceType: organizationAuditLogs.resourceType,
    resourceId: organizationAuditLogs.resourceId, resourceName: organizationAuditLogs.resourceName,
    details: organizationAuditLogs.details, createdAt: organizationAuditLogs.createdAt,
    actorId: organizationAuditLogs.actorUserId, actorName: users.name, actorEmail: users.email,
  }).from(organizationAuditLogs).leftJoin(users, eq(users.id, organizationAuditLogs.actorUserId))
    .where(and(...filters)).orderBy(desc(organizationAuditLogs.createdAt)).limit(category ? 3000 : limit);
  const picked = (category ? rows.filter((row) => matchesCategory(row.action, category)) : rows).slice(0, limit);
  return describeAuditEvents(organizationId, picked as any);
});
