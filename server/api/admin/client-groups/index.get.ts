import { eq } from "drizzle-orm";
import { clientGroups } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { requireMinRole } from "~~/server/utils/permission";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  return useDrizzle().select().from(clientGroups).where(eq(clientGroups.organizationId, (user as any).organizationId || "org_default")).orderBy(clientGroups.name);
});
