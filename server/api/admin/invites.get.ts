import { eq } from "drizzle-orm";
import { deptInvites } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";

export default defineEventHandler(async (event) => {
  const { user } = await requireUserSession(event);
  
  if (user.role !== "admin") {
    throw createError({ status: 403, message: "Forbidden: Admins only." });
  }

  const db = useDrizzle();
  const list = await db
    .select()
    .from(deptInvites)
    .where(eq(deptInvites.organizationId, user.organizationId));

  const requestHost = getRequestHeader(event, "x-forwarded-host") || getRequestHeader(event, "host") || "127.0.0.1:3000";
  const protocol = getRequestHeader(event, "x-forwarded-proto") || (requestHost.includes("localhost") || requestHost.includes("127.0.0.1") ? "http" : "https");
  const host = process.env.NUXT_PUBLIC_SITE_URL || `${protocol}://${requestHost}`;

  const now = Date.now();
  const invites = list.map((inv) => {
    const expMs = new Date(inv.expiresAt).getTime();
    const isExpired = inv.status === "expired" || (inv.status === "pending" && (!Number.isFinite(expMs) || expMs <= now));
    return {
      ...inv,
      status: isExpired && inv.status === "pending" ? "expired" : inv.status,
      isExpired,
      inviteUrl: `${host}/auth/invite?token=${inv.token}`,
    };
  });

  return {
    success: true,
    invites,
  };
});
