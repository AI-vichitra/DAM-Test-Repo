import { and, desc, eq, sql } from "drizzle-orm";
import { ulid } from "ulidx";
import { deptInvites, userDepartmentAccess, userOrganizations, users } from "~~/server/database/schema";
import { getUser } from "~~/server/utils/db";
import { useDrizzle } from "~~/server/utils/drizzle";

export async function redeemInviteRecord(
  invite: typeof deptInvites.$inferSelect,
  user: { id: string; email?: string | null },
) {
  const db = useDrizzle();
  const assignedRole = (invite as any).role || "team_member";

  await db
    .update(users)
    .set({
      role: assignedRole,
      departmentId: invite.departmentId,
      organizationId: invite.organizationId,
      approvalStatus: "active",
      status: "active",
    })
    .where(eq(users.id, user.id));

  try {
    await db
      .insert(userOrganizations)
      .values({
        id: ulid(),
        userId: user.id,
        organizationId: invite.organizationId,
        role: assignedRole,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .onConflictDoNothing();
  } catch {}

  if (invite.departmentId && invite.departmentId !== "global") {
    try {
      await db
        .insert(userDepartmentAccess)
        .values({
          id: ulid(),
          userId: user.id,
          organizationId: invite.organizationId,
          departmentId: invite.departmentId,
        })
        .onConflictDoNothing();
    } catch {}
  }

  await db
    .update(deptInvites)
    .set({ status: "accepted" })
    .where(eq(deptInvites.id, invite.id));

  return getUser(user.id);
}

export async function autoAcceptPendingInviteForUser(user: {
  id: string;
  email?: string | null;
}) {
  if (!user?.id || !user?.email) return null;

  const db = useDrizzle();
  const normalizedEmail = user.email.trim().toLowerCase();

  const pendingInvites = await db
    .select()
    .from(deptInvites)
    .where(
      and(
        sql`LOWER(${deptInvites.email}) = ${normalizedEmail}`,
        eq(deptInvites.status, "pending"),
      ),
    )
    .orderBy(desc(deptInvites.createdAt));

  const now = Date.now();
  let validInvite: (typeof pendingInvites)[number] | undefined;

  for (const candidate of pendingInvites) {
    const exp = new Date(candidate.expiresAt).getTime();
    if (!Number.isFinite(exp) || exp <= now) {
      await db
        .update(deptInvites)
        .set({ status: "expired" })
        .where(eq(deptInvites.id, candidate.id))
        .catch(() => {});
      continue;
    }
    if (!validInvite) {
      validInvite = candidate;
    }
  }

  if (!validInvite) return null;

  return redeemInviteRecord(validInvite, user);
}
