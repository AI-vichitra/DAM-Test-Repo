import { requireMinRole } from "~~/server/utils/permission";
import { listHierarchyRoots, getHierarchyChildren } from "~~/server/utils/orgHierarchy";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const orgId = (user as any).organizationId || "org_default";
  const roots = await listHierarchyRoots(orgId);
  const build = async (node: (typeof roots)[number]): Promise<any> => ({
    ...node,
    children: await Promise.all((await getHierarchyChildren(orgId, node.id)).map(build)),
  });
  return Promise.all(roots.map(build));
});
