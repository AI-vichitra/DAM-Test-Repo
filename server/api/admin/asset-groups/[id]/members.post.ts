import { and, eq } from "drizzle-orm";
import { ulid } from "ulidx";
import { assetGroups, assetGroupMembers, users } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { requireMinRole } from "~~/server/utils/permission";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const orgId = (user as any).organizationId || "org_default";
  const groupId = getRouterParam(event, "id")!;
  const body = await readBody<{ userId?: string }>(event);
  if (!body.userId) throw createError({ status: 400, message: "Choose an organization user." });
  const db = useDrizzle();
  const [group] = await db.select({ id: assetGroups.id }).from(assetGroups).where(and(eq(assetGroups.id, groupId), eq(assetGroups.organizationId, orgId))).limit(1);
  const [member] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, body.userId), eq(users.organizationId, orgId), eq(users.approvalStatus, "active"))).limit(1);
  if (!group || !member) throw createError({ status: 404, message: "Group or active organization member not found." });
  await db.insert(assetGroupMembers).values({ id: ulid(), organizationId: orgId, groupId, userId: member.id, addedBy: user.id, createdAt: new Date() }).onConflictDoNothing();
  return { added: true };
});
