import { searchFiles } from "~~/server/utils/db";
import { verifyBucket } from "~~/server/utils/permission";
import { authorizeDatasetScope } from "~~/server/utils/hierarchyDataset";
import { resolveHierarchyScopePaths } from "~~/server/utils/hierarchySearch";

const one = (value: unknown) => {
  const text = String(Array.isArray(value) ? value[0] : value ?? "").trim();
  return text || null;
};

const parseDate = (value: unknown, endOfDay = false) => {
  const text = one(value);
  if (!text) return undefined;
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z` : text);
  if (!Number.isFinite(date.getTime())) throw createError({ status: 400, message: `Invalid date: ${text}` });
  return date;
};

/**
 * Keyword search with optional filters:
 * verticalId, companyId, projectId, clientGroupId, datasetId, type, tags (comma list), dateFrom, dateTo.
 * A keyword is required unless at least one filter is set.
 */
export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canView");
  const query = getQuery(event);
  const organizationId = (user as any).organizationId || "org_default";
  const q = one(query.q) || "";
  const tags = String(query.tags || "").split(",").map((tag) => tag.trim()).filter(Boolean);
  const scope = {
    verticalId: one(query.verticalId),
    companyId: one(query.companyId),
    projectId: one(query.projectId),
    clientGroupId: one(query.clientGroupId),
  };
  const type = one(query.type) || undefined;
  const dateFrom = parseDate(query.dateFrom);
  const dateTo = parseDate(query.dateTo, true);
  const hasFilter = Object.values(scope).some(Boolean) || !!type || tags.length > 0 || !!dateFrom || !!dateTo || !!one(query.datasetId);
  if (!q && !hasFilter) return [];

  const authorizedDatasetId = await authorizeDatasetScope(organizationId, one(query.datasetId) || undefined, (user as any).role || "");
  const pathPrefixes = await resolveHierarchyScopePaths(organizationId, scope);
  return await searchFiles(
    bucket.name,
    q,
    organizationId,
    user.id,
    (user as any).role,
    (user as any).accessibleDepartmentIds,
    authorizedDatasetId,
    {
      pathPrefixes: pathPrefixes ?? undefined,
      type,
      tags,
      dateFrom,
      dateTo,
      // A filtered search is looking for assets, not folders.
      includeFolders: hasFilter ? false : undefined,
    },
  );
});
