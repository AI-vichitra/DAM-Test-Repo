import { and, eq } from "drizzle-orm";
import { assetGroups, assetGroupMembers, users } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { requireMinRole } from "~~/server/utils/permission";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const orgId = (user as any).organizationId || "org_default";
  const db = useDrizzle();
  const groups = await db.select().from(assetGroups).where(eq(assetGroups.organizationId, orgId)).orderBy(assetGroups.name);
  return Promise.all(groups.map(async (group) => ({
    ...group,
    members: await db.select({ id: users.id, name: users.name, email: users.email }).from(assetGroupMembers)
      .innerJoin(users, eq(users.id, assetGroupMembers.userId))
      .where(and(eq(assetGroupMembers.groupId, group.id), eq(assetGroupMembers.organizationId, orgId))),
  })));
});
