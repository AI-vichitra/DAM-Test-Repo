import { eq } from "drizzle-orm";
import { deptInvites, organizations, orgDepartments } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";

export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, "token");
  if (!token) {
    throw createError({ statusCode: 400, message: "Token is required." });
  }

  const db = useDrizzle();
  const [invite] = await db
    .select()
    .from(deptInvites)
    .where(eq(deptInvites.token, token));

  if (!invite) {
    throw createError({ statusCode: 404, message: "Invitation not found." });
  }

  if (invite.status === "accepted") {
    throw createError({ statusCode: 400, message: "This invitation has already been accepted." });
  }

  const expiresAtMs = new Date(invite.expiresAt).getTime();
  if (invite.status === "expired" || !Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
    if (invite.status !== "expired") {
      await db
        .update(deptInvites)
        .set({ status: "expired" })
        .where(eq(deptInvites.id, invite.id));
    }
    throw createError({ statusCode: 410, message: "Invitation link has expired." });
  }

  // Get department name and org name
  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, invite.organizationId));

  const [dept] = await db
    .select()
    .from(orgDepartments)
    .where(eq(orgDepartments.id, invite.departmentId));

  const ROLE_LABELS: Record<string, string> = {
    admin: "Admin",
    dept_head: "Department Head",
    team_lead: "Team Lead",
    team_member: "Team Member",
    guest: "Guest",
  };

  const role = (invite as any).role || "team_member";

  return {
    success: true,
    email: invite.email,
    organizationId: invite.organizationId,
    departmentId: invite.departmentId,
    role,
    roleLabel: ROLE_LABELS[role] || "Team Member",
    orgName: org?.name || "Organization",
    deptName: dept?.name || (invite.departmentId === "global" ? "All Departments" : "Department"),
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
});
