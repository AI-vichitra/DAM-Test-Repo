import { eq, and } from "drizzle-orm";
import { organizations, orgDepartments, deptInvites } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { ulid } from "ulidx";
import { randomUUID } from "crypto";
import { getApprovedUser } from "~~/server/utils/permission";
import { sendOrgInviteEmailDetailed } from "~~/server/utils/mailer";

export default defineEventHandler(async (event) => {
  const user = await getApprovedUser(event);
  
  if (user.role !== "admin") {
    throw createError({ status: 403, message: "Forbidden: Admins only." });
  }


  const deptId = getRouterParam(event, "id");
  if (!deptId) {
    throw createError({ status: 400, message: "Department ID is required." });
  }

  const body = await readBody(event);
  if (!body || !body.email || typeof body.email !== "string" || !body.email.trim()) {
    throw createError({ status: 400, message: "Valid email is required." });
  }

  const db = useDrizzle();
  const orgId = user.organizationId || "org_default";

  const DEFAULT_DEPT_MAP: Record<string, { name: string; parentId: string | null }> = {
    dept_product: { name: "Product & Engineering", parentId: null },
    dept_design: { name: "Creative & Design", parentId: null },
    dept_marketing: { name: "Marketing & Content", parentId: null },
    dept_finance: { name: "Finance & Operations", parentId: null },
    dept_ui: { name: "UI/UX & Graphics", parentId: "dept_design" },
    dept_3d: { name: "3D Motion & Studio", parentId: "dept_design" },
  };

  // 1. Try finding department in user's organization
  let [dept] = await db
    .select()
    .from(orgDepartments)
    .where(and(eq(orgDepartments.id, deptId), eq(orgDepartments.organizationId, orgId)));

  // 2. Fallback: find by ID across organizations (e.g. if created under org_default)
  if (!dept) {
    const [anyDept] = await db
      .select()
      .from(orgDepartments)
      .where(eq(orgDepartments.id, deptId));
    if (anyDept) {
      dept = anyDept;
    }
  }

  // 3. Fallback: auto-provision if it's a default department or known template
  if (!dept) {
    const defaultDef = DEFAULT_DEPT_MAP[deptId];
    if (defaultDef) {
      const newDept = {
        id: deptId,
        organizationId: orgId,
        name: defaultDef.name,
        parentId: defaultDef.parentId,
        folderId: null,
        gdriveFolderId: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      try {
        await db.insert(orgDepartments).values(newDept);
        dept = newDept as any;
      } catch {
        const [retryDept] = await db.select().from(orgDepartments).where(eq(orgDepartments.id, deptId));
        if (retryDept) dept = retryDept;
      }
    }
  }

  // 4. Fallback: find by name matching deptId
  if (!dept) {
    const [nameMatch] = await db
      .select()
      .from(orgDepartments)
      .where(eq(orgDepartments.name, deptId));
    if (nameMatch) {
      dept = nameMatch;
    }
  }

  if (!dept) {
    throw createError({ status: 404, message: "Department not found in your organization." });
  }

  const email = body.email.trim().toLowerCase();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!email || !emailRegex.test(email)) {
    throw createError({ status: 400, message: "A valid email address (e.g. manager@company.com) is required." });
  }

  const token = randomUUID();
  const rawHours = Number(body?.expiresInHours);
  const expiresInHours = Number.isFinite(rawHours) ? Math.min(720, Math.max(1, Math.round(rawHours))) : 168;
  const expiresAt = new Date(Date.now() + expiresInHours * 60 * 60 * 1000);

  const inviteRole = body?.role && ["admin", "dept_head", "team_lead", "team_member", "guest"].includes(body.role)
    ? body.role
    : "dept_head";

  const targetOrgId = user.organizationId || dept.organizationId || "org_default";
  const inviteId = ulid();
  await db.insert(deptInvites).values({
    id: inviteId,
    organizationId: targetOrgId,
    departmentId: dept.id,
    role: inviteRole,
    email,
    token,
    status: "pending",
    expiresAt,
    createdAt: new Date(),
  });

  // Resolve Organization Name for email
  let orgName = "Organization";
  const [org] = await db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, targetOrgId))
    .limit(1);
  if (org?.name) orgName = org.name;

  // Dynamically resolve active request host and protocol
  const requestHost = getRequestHeader(event, "x-forwarded-host") || getRequestHeader(event, "host") || "127.0.0.1:3000";
  const protocol = getRequestHeader(event, "x-forwarded-proto") || (requestHost.includes("localhost") || requestHost.includes("127.0.0.1") ? "http" : "https");
  const host = process.env.NUXT_PUBLIC_SITE_URL || `${protocol}://${requestHost}`;
  const inviteUrl = `${host}/auth/invite?token=${token}`;

  const mailResult = await sendOrgInviteEmailDetailed({
    sender: { name: user.name, email: user.email },
    organizationName: orgName,
    recipientEmail: email,
    inviteUrl,
    expiresAt,
    role: inviteRole,
    departmentName: dept.name,
  });

  return {
    success: true,
    inviteId,
    inviteUrl,
    expiresAt: expiresAt.toISOString(),
    sentViaSmtp: mailResult.sent,
    smtpConfigured: mailResult.configured,
    smtpError: mailResult.error,
  };
});
