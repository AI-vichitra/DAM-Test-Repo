import { and, desc, eq, isNull } from "drizzle-orm";
import { files } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { requireFileViewAccess, verifyBucket } from "~~/server/utils/permission";

/** DAM_V2 "exported from" links: the assets exported from this source file (e.g. a PNG from a PSD). */
export default defineEventHandler(async (event) => {
  const { user } = await verifyBucket(event, "canView");
  const id = String(getRouterParam(event, "id") || "");
  if (!id) throw createError({ status: 400, message: "A file id is required." });
  await requireFileViewAccess(user, id);
  return useDrizzle().select({ id: files.id, name: files.name, type: files.type, parentId: files.parentId, createdAt: files.createdAt })
    .from(files)
    .where(and(eq(files.organizationId, (user as any).organizationId || "org_default"), eq(files.sourceFileId, id), isNull(files.deletedAt)))
    .orderBy(desc(files.createdAt))
    .limit(50);
});
