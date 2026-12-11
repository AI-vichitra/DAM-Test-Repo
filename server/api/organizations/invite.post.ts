import { randomUUID } from "crypto";
import { ulid } from "ulidx";
import { eq } from "drizzle-orm";
import { getApprovedUser } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { organizations, orgDepartments, deptInvites } from "~~/server/database/schema";
import { sendOrgInviteEmailDetailed } from "~~/server/utils/mailer";
import { getOrgDepartments } from "~~/server/utils/db";

export default defineEventHandler(async (event) => {
  const user = await getApprovedUser(event);
  if (
    (user as any).role !== "admin" &&
    (user as any).role !== "dept_head" &&
    (user as any).permissions?.canApproveUsers !== true
  ) {
    throw createError({
      statusCode: 403,
      message: "Only administrators or department heads can send organization invitations.",
    });
  }

  const body = await readBody<{
    email?: string;
    departmentId?: string;
    role?: string;
    expiresInHours?: number;
  }>(event);
  if (!body || !body.email || typeof body.email !== "string" || !body.email.trim()) {
    throw createError({ status: 400, message: "Valid email address is required." });
  }

  const email = body.email.trim().toLowerCase();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    throw createError({ status: 400, message: "A valid email address (e.g. colleague@company.com) is required." });
  }

  const allowedRoles = ["admin", "dept_head", "team_lead", "team_member", "guest"];
  let targetRole = body.role && allowedRoles.includes(body.role) ? body.role : "team_member";
  // Non-admins cannot invite someone as admin or dept_head
  if ((user as any).role !== "admin" && (targetRole === "admin" || targetRole === "dept_head")) {
    targetRole = "team_lead";
  }

  const db = useDrizzle();
  const orgId = (user as any).organizationId || "org_default";

  // Fetch Organization Name
  let orgName = "Organization";
  if (orgId) {
    const [org] = await db
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (org?.name) orgName = org.name;
  }

  // Determine Target Department & Department Name
  const orgDepts = await getOrgDepartments(orgId);
  let targetDeptId = body.departmentId || (user as any).departmentId;
  if (!targetDeptId) {
    targetDeptId = orgDepts?.[0]?.id || "global";
  }
  const targetDeptName = orgDepts?.find((d: any) => d.id === targetDeptId)?.name;

  const token = randomUUID();
  const rawHours = Number(body.expiresInHours);
  const expiresInHours = Number.isFinite(rawHours) ? Math.min(720, Math.max(1, Math.round(rawHours))) : 168;
  const expiresAt = new Date(Date.now() + expiresInHours * 60 * 60 * 1000);
  const inviteId = ulid();

  await db.insert(deptInvites).values({
    id: inviteId,
    organizationId: orgId,
    departmentId: targetDeptId,
    role: targetRole,
    email,
    token,
    status: "pending",
    expiresAt,
    createdAt: new Date(),
  });

  // Resolve invite URL host
  const requestHost = getRequestHeader(event, "x-forwarded-host") || getRequestHeader(event, "host") || "127.0.0.1:3000";
  const protocol = getRequestHeader(event, "x-forwarded-proto") || (requestHost.includes("localhost") || requestHost.includes("127.0.0.1") ? "http" : "https");
  const host = process.env.NUXT_PUBLIC_SITE_URL || `${protocol}://${requestHost}`;
  const inviteUrl = `${host}/auth/invite?token=${token}`;

  // Dispatch SMTP Email
  const mailResult = await sendOrgInviteEmailDetailed({
    sender: { name: user.name, email: user.email },
    organizationName: orgName,
    recipientEmail: email,
    inviteUrl,
    expiresAt,
    role: targetRole,
    departmentName: targetDeptName,
  });

  return {
    success: true,
    email,
    inviteUrl,
    expiresAt: expiresAt.toISOString(),
    sentViaSmtp: mailResult.sent,
    smtpConfigured: mailResult.configured,
    smtpError: mailResult.error,
    message: mailResult.sent
      ? `Invitation email successfully sent to ${email} via SMTP!`
      : `Invitation created! Share link: ${inviteUrl}`,
  };
});
