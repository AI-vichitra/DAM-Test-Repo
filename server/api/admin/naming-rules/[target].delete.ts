import { and, eq, isNull } from "drizzle-orm";
import { hierarchyNamingRules } from "~~/server/database/schema";
import { requireMinRole } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

/** Remove a vertical's own rule (it then falls back to the org default). */
export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const organizationId = (user as any).organizationId || "org_default";
  const target = getRouterParam(event, "target")!;
  const verticalId = target === "default" ? null : target;
  const removed = await useDrizzle().delete(hierarchyNamingRules).where(and(
    eq(hierarchyNamingRules.organizationId, organizationId),
    verticalId ? eq(hierarchyNamingRules.verticalId, verticalId) : isNull(hierarchyNamingRules.verticalId),
  )).returning();
  if (removed.length) {
    await logOrganizationEvent({ organizationId, actorUserId: user.id, action: "naming_rule_delete", resourceType: "naming_rule", resourceId: removed[0].id, resourceName: verticalId || "default" });
  }
  return { deleted: removed.length };
});
