import { eq, and } from "drizzle-orm";
import { ulid } from "ulidx";
import { clientGroups } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { requireMinRole } from "~~/server/utils/permission";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const organizationId = (user as any).organizationId || "org_default";
  const name = String((await readBody(event))?.name || "").trim();
  if (!name || name.length > 200) throw createError({ status: 400, message: "Group name must be 1 to 200 characters." });
  const slug = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!slug) throw createError({ status: 400, message: "Enter a name containing letters or numbers." });
  const db = useDrizzle();
  if ((await db.select({ id: clientGroups.id }).from(clientGroups).where(and(eq(clientGroups.organizationId, organizationId), eq(clientGroups.slug, slug))).limit(1)).length) {
    throw createError({ status: 409, message: "A client group with this name already exists." });
  }
  const [group] = await db.insert(clientGroups).values({ id: ulid(), organizationId, name, slug, createdAt: new Date() }).returning();
  return group;
});
