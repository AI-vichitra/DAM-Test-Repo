import { searchFiles } from "~~/server/utils/db";
import { verifyBucket } from "~~/server/utils/permission";

export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canView");
  const { q }: { q: string } = getQuery(event);
  if (!q || !String(q).trim()) {
    return [];
  }
  return await searchFiles(
    bucket.name,
    q,
    (user as any).organizationId || "org_default",
    user.id,
    (user as any).role,
    (user as any).accessibleDepartmentIds,
  );
});
