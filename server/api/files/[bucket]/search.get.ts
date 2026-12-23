import { searchFiles } from "~~/server/utils/db";
import { verifyBucket } from "~~/server/utils/permission";
import { authorizeDatasetScope } from "~~/server/utils/hierarchyDataset";

export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canView");
  const { q, datasetId }: { q: string; datasetId?: string } = getQuery(event) as any;
  if (!q || !String(q).trim()) {
    return [];
  }
  const authorizedDatasetId = await authorizeDatasetScope(
    (user as any).organizationId || "org_default",
    datasetId,
    (user as any).role || "",
  );
  return await searchFiles(
    bucket.name,
    q,
    (user as any).organizationId || "org_default",
    user.id,
    (user as any).role,
    (user as any).accessibleDepartmentIds,
    authorizedDatasetId,
  );
});
