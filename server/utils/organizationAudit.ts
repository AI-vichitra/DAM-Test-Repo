import { desc, eq } from "drizzle-orm";
import { ulid } from "ulidx";
import { organizationAuditLogs } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";

export async function logOrganizationEvent(input: {
  organizationId: string;
  actorUserId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  resourceName?: string | null;
  details?: Record<string, unknown>;
}) {
  try {
    await useDrizzle().insert(organizationAuditLogs).values({
      id: ulid(), organizationId: input.organizationId, actorUserId: input.actorUserId || null,
      action: input.action, resourceType: input.resourceType, resourceId: input.resourceId || null,
      resourceName: input.resourceName || null, details: input.details || {}, createdAt: new Date(),
    });
  } catch (error) {
    console.error("[OrganizationAudit] Failed to record event", error);
  }
}

export const listOrganizationAuditEvents = (organizationId: string, limit: number) => useDrizzle()
  .select().from(organizationAuditLogs)
  .where(eq(organizationAuditLogs.organizationId, organizationId))
  .orderBy(desc(organizationAuditLogs.createdAt)).limit(limit);
