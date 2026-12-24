import { and, eq, isNull } from "drizzle-orm";
import { ulid } from "ulidx";
import { hierarchyNamingRules, orgHierarchyNodes } from "~~/server/database/schema";
import { requireMinRole } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";
import { validateNamingTemplate } from "~~/shared/utils/hierarchy-naming";

/** Create or update the naming rule for a vertical, or for the org ("default"). */
export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const organizationId = (user as any).organizationId || "org_default";
  const target = getRouterParam(event, "target")!;
  const verticalId = target === "default" ? null : target;
  const body = await readBody<{ template?: string; maxDescriptionLen?: number; enforce?: boolean }>(event);
  const template = String(body.template || "").trim();
  const errors = validateNamingTemplate(template);
  if (errors.length) throw createError({ status: 400, message: errors.join(" ") });
  const maxDescriptionLen = Math.round(Number(body.maxDescriptionLen ?? 60));
  if (!Number.isFinite(maxDescriptionLen) || maxDescriptionLen < 5 || maxDescriptionLen > 120) {
    throw createError({ status: 400, message: "Description length must be between 5 and 120 characters." });
  }
  const db = useDrizzle();
  if (verticalId) {
    const [vertical] = await db.select({ id: orgHierarchyNodes.id }).from(orgHierarchyNodes).where(and(
      eq(orgHierarchyNodes.id, verticalId), eq(orgHierarchyNodes.organizationId, organizationId), eq(orgHierarchyNodes.nodeType, "vertical"),
    )).limit(1);
    if (!vertical) throw createError({ status: 404, message: "Vertical not found." });
  }
  const scope = and(
    eq(hierarchyNamingRules.organizationId, organizationId),
    verticalId ? eq(hierarchyNamingRules.verticalId, verticalId) : isNull(hierarchyNamingRules.verticalId),
  );
  const values = { template, maxDescriptionLen, enforce: body.enforce !== false, updatedBy: user.id, updatedAt: new Date() };
  const [existing] = await db.select({ id: hierarchyNamingRules.id }).from(hierarchyNamingRules).where(scope).limit(1);
  const [saved] = existing
    ? await db.update(hierarchyNamingRules).set(values).where(eq(hierarchyNamingRules.id, existing.id)).returning()
    : await db.insert(hierarchyNamingRules).values({ id: ulid(), organizationId, verticalId, ...values }).returning();
  await logOrganizationEvent({ organizationId, actorUserId: user.id, action: "naming_rule_update", resourceType: "naming_rule", resourceId: saved.id, resourceName: verticalId || "default", details: { template, maxDescriptionLen, enforce: values.enforce } });
  return saved;
});
