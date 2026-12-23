import { and, eq, isNull } from "drizzle-orm";
import { files, orgHierarchyNodes } from "~~/server/database/schema";
import { requireMinRole } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { createHierarchyStorageFolder } from "~~/server/utils/hierarchyStorage";
import { refreshHierarchyDatasetAssignments } from "~~/server/utils/hierarchyDataset";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const organizationId = (user as any).organizationId || "org_default";
  const db = useDrizzle();
  const orderedTypes = ["vertical", "company", "project", "dataset"];
  const nodes = await db.select().from(orgHierarchyNodes).where(eq(orgHierarchyNodes.organizationId, organizationId));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  let linked = 0;

  for (const nodeType of orderedTypes) {
    for (const node of nodes.filter((item) => item.nodeType === nodeType)) {
      const parent = node.parentId ? byId.get(node.parentId) : null;
      if (node.parentId && !parent) continue;
      const shouldUseDrive = (user as any).orgType === "gdrive";
      const currentId = shouldUseDrive ? node.gdriveFolderId : node.folderId;
      if (currentId) {
        const [existingFolder] = shouldUseDrive
          ? [true]
          : await db.select({ id: files.id }).from(files).where(and(
              eq(files.id, currentId), eq(files.organizationId, organizationId),
              eq(files.type, "folder"), isNull(files.deletedAt),
            )).limit(1);
        if (existingFolder) continue;
      }

      const storageFolder = await createHierarchyStorageFolder(user, node.name, parent);
      const [updated] = await db.update(orgHierarchyNodes).set({ ...storageFolder, updatedAt: new Date() })
        .where(and(eq(orgHierarchyNodes.id, node.id), eq(orgHierarchyNodes.organizationId, organizationId))).returning();
      byId.set(node.id, updated);
      linked += 1;
    }
  }

  await refreshHierarchyDatasetAssignments(organizationId);
  return { linked, total: nodes.length };
});
