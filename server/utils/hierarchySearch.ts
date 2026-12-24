import { and, eq, inArray, isNull } from "drizzle-orm";
import { files, orgHierarchyNodes } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";

export type HierarchyScopeQuery = {
  verticalId?: string | null;
  companyId?: string | null;
  projectId?: string | null;
  clientGroupId?: string | null;
};

/**
 * Turns hierarchy filters into storage folder paths. The most specific filter
 * wins (project > company > client group > vertical). Returns null when no
 * hierarchy filter is set, and an empty list when the scope has no local folder.
 */
export async function resolveHierarchyScopePaths(organizationId: string, scope: HierarchyScopeQuery): Promise<string[] | null> {
  const db = useDrizzle();
  let nodeIds: string[] = [];
  if (scope.projectId) nodeIds = [scope.projectId];
  else if (scope.companyId) nodeIds = [scope.companyId];
  else if (scope.clientGroupId) {
    const companies = await db.select({ id: orgHierarchyNodes.id }).from(orgHierarchyNodes).where(and(
      eq(orgHierarchyNodes.organizationId, organizationId),
      eq(orgHierarchyNodes.nodeType, "company"),
      eq(orgHierarchyNodes.clientGroupId, scope.clientGroupId),
    ));
    nodeIds = companies.map((company: { id: string }) => company.id);
  } else if (scope.verticalId) nodeIds = [scope.verticalId];
  else return null;
  if (!nodeIds.length) return [];

  const nodes = await db.select({ folderId: orgHierarchyNodes.folderId }).from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.organizationId, organizationId),
    inArray(orgHierarchyNodes.id, nodeIds),
  ));
  const folderIds = nodes.map((node: { folderId: string | null }) => node.folderId).filter(Boolean) as string[];
  if (!folderIds.length) return [];
  const folders = await db.select({ path: files.path }).from(files).where(and(
    eq(files.organizationId, organizationId),
    inArray(files.id, folderIds),
    eq(files.type, "folder"),
    isNull(files.deletedAt),
  ));
  return folders.map((folder: { path: string }) => folder.path);
}
