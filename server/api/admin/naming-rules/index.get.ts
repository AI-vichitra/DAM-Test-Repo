import { and, eq } from "drizzle-orm";
import { hierarchyNamingRules, orgHierarchyNodes } from "~~/server/database/schema";
import { requireMinRole } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { DEFAULT_NAMING_TEMPLATE } from "~~/shared/utils/hierarchy-naming";

/** Naming rules for the organization default and each vertical. */
export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const organizationId = (user as any).organizationId || "org_default";
  const db = useDrizzle();
  const [rules, verticals] = await Promise.all([
    db.select().from(hierarchyNamingRules).where(eq(hierarchyNamingRules.organizationId, organizationId)),
    db.select({ id: orgHierarchyNodes.id, name: orgHierarchyNodes.name }).from(orgHierarchyNodes).where(and(
      eq(orgHierarchyNodes.organizationId, organizationId), eq(orgHierarchyNodes.nodeType, "vertical"),
    )),
  ]);
  return { defaultTemplate: DEFAULT_NAMING_TEMPLATE, rules, verticals };
});
