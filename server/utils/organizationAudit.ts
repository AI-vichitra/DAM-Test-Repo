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

const recentEventKeys = new Map<string, number>();

/**
 * Same as logOrganizationEvent, but records the same actor + action + resource
 * at most once per window. Used for previews and downloads, which the UI can
 * request many times in a row (thumbnails, range requests).
 */
export async function logOrganizationEventThrottled(input: Parameters<typeof logOrganizationEvent>[0], windowMs = 5 * 60 * 1000) {
  const key = `${input.organizationId}|${input.actorUserId || "anon"}|${input.action}|${input.resourceId || ""}`;
  const now = Date.now();
  const last = recentEventKeys.get(key);
  if (last && now - last < windowMs) return;
  recentEventKeys.set(key, now);
  if (recentEventKeys.size > 5000) {
    for (const [entry, at] of recentEventKeys) if (now - at >= windowMs) recentEventKeys.delete(entry);
  }
  await logOrganizationEvent(input);
}

export const listOrganizationAuditEvents = (organizationId: string, limit: number) => useDrizzle()
  .select().from(organizationAuditLogs)
  .where(eq(organizationAuditLogs.organizationId, organizationId))
  .orderBy(desc(organizationAuditLogs.createdAt)).limit(limit);
