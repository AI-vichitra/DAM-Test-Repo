import { and, eq, inArray } from "drizzle-orm";
import { ulid } from "ulidx";
import { assetGroups, assetGroupMembers, users } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { requireMinRole } from "~~/server/utils/permission";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const orgId = (user as any).organizationId || "org_default";
  const body = await readBody<{ name?: string; description?: string; userIds?: string[] }>(event);
  const name = String(body.name || "").trim();
  if (!name || name.length > 120) throw createError({ status: 400, message: "Group name must be between 1 and 120 characters." });
  const db = useDrizzle();
  if ((await db.select({ id: assetGroups.id }).from(assetGroups).where(and(eq(assetGroups.organizationId, orgId), eq(assetGroups.name, name))).limit(1)).length) throw createError({ status: 409, message: "A group with this name already exists." });
  const userIds = [...new Set(body.userIds || [])];
  const members = userIds.length ? await db.select({ id: users.id }).from(users).where(and(eq(users.organizationId, orgId), eq(users.approvalStatus, "active"), inArray(users.id, userIds))) : [];
  if (members.length !== userIds.length) throw createError({ status: 404, message: "One or more active organization members were not found." });
  const id = ulid();
  await db.insert(assetGroups).values({ id, organizationId: orgId, name, description: String(body.description || "").trim(), createdBy: user.id, createdAt: new Date() });
  if (members.length) await db.insert(assetGroupMembers).values(members.map((member) => ({ id: ulid(), organizationId: orgId, groupId: id, userId: member.id, addedBy: user.id, createdAt: new Date() })));
  return { id, name, description: String(body.description || "").trim(), members: members.map((member) => member.id) };
});
