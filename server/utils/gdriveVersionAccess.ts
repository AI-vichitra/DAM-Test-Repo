import { and, eq } from "drizzle-orm";
import { users } from "~~/server/database/schema";
import { getGDriveAccessToken, getGDriveConnection } from "~~/server/utils/gdrive";
import { useDrizzle } from "~~/server/utils/drizzle";

export async function getVersionDriveAccess(user: any) {
  const organizationId = user.organizationId || "org_default";
  let credentialUserId = user.id;
  if (user.role !== "admin") {
    const [admin] = await useDrizzle().select({ id: users.id }).from(users).where(and(eq(users.organizationId, organizationId), eq(users.role, "admin"))).limit(1);
    if (admin) credentialUserId = admin.id;
  }
  const connection = await getGDriveConnection(credentialUserId);
  if (!connection || connection.status !== "approved") throw createError({ status: 403, message: "Google Drive access is not approved for this organization." });
  return { token: await getGDriveAccessToken(credentialUserId), credentialUserId };
}
