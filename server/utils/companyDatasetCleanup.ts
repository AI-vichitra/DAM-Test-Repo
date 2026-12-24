import { ulid } from "ulidx";
import { and, eq } from "drizzle-orm";
import { files, organizationMigrations, orgHierarchyNodes } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { deleteStructureNode } from "~~/server/utils/structureDeletion";

/**
 * One-time cleanup when companies stopped getting standard data sets
 * automatically: removes the company-level data sets that were created
 * automatically and are still completely empty (no files, no folders).
 * Data sets with anything in them, and ones an admin made by hand, stay.
 * Each removal is a normal structure delete, so it is listed in Structure >
 * Recently deleted and can be restored.
 */
const MIGRATION = "company_datasets_on_demand_v1";
export const SYSTEM_ACTOR = { id: "system", email: null, name: "System" };

export async function runCompanyDatasetCleanupOnce(organizationId: string) {
  const db = useDrizzle();
  // Claim the migration first, so two requests never run it twice.
  try {
    await db.insert(organizationMigrations).values({ id: ulid(), organizationId, name: MIGRATION, ranAt: new Date() });
  } catch {
    return { ran: false, removed: 0 };
  }
  const nodes = await db.select().from(orgHierarchyNodes).where(eq(orgHierarchyNodes.organizationId, organizationId));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const candidates = nodes.filter((node) => {
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    return node.nodeType === "dataset" && parent?.nodeType === "company" && !!node.folderId && !node.gdriveFolderId
      && !!(node.metadata as any)?.vocabularyValue && !nodes.some((child) => child.parentId === node.id);
  });
  const removed: string[] = [];
  for (const dataset of candidates) {
    const [anything] = await db.select({ id: files.id }).from(files).where(eq(files.parentId, dataset.folderId!)).limit(1);
    if (anything) continue; // something inside (even in Trash): keep it
    try {
      await deleteStructureNode(SYSTEM_ACTOR, organizationId, dataset.id, {}, { reason: "company_dataset_cleanup" });
      removed.push(`${byId.get(dataset.parentId!)?.name} / ${dataset.name}`);
    } catch (error) {
      console.warn(`[company-dataset-cleanup] kept ${dataset.name}:`, (error as Error)?.message || error);
    }
  }
  await db.update(organizationMigrations).set({ details: JSON.stringify({ removed }) })
    .where(and(eq(organizationMigrations.organizationId, organizationId), eq(organizationMigrations.name, MIGRATION)));
  if (removed.length) console.info(`[company-dataset-cleanup] removed ${removed.length} empty company data set(s): ${removed.join(", ")}`);
  return { ran: true, removed: removed.length };
}
