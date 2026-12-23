import { and, eq, isNull } from "drizzle-orm";
import { ulid } from "ulidx";
import { files, hierarchyDatasetVocabulary, orgHierarchyNodes } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { createHierarchyStorageFolder } from "~~/server/utils/hierarchyStorage";

const DEFAULT_DATASETS = ["Brief", "Strategy", "Creative", "Work", "Reports", "Reference"];

export async function ensureHierarchyDatasetVocabulary(organizationId: string, verticalId: string) {
  const db = useDrizzle();
  const current = await db.select({ id: hierarchyDatasetVocabulary.id }).from(hierarchyDatasetVocabulary).where(and(
    eq(hierarchyDatasetVocabulary.organizationId, organizationId), eq(hierarchyDatasetVocabulary.verticalId, verticalId),
  )).limit(1);
  if (current.length) return;
  await db.insert(hierarchyDatasetVocabulary).values(DEFAULT_DATASETS.map((value, sortOrder) => ({
    id: ulid(), organizationId, verticalId, value, label: value, active: true, sortOrder, createdAt: new Date(),
  })));
}

export async function ensureDatasetFolderForContainer(user: any, organizationId: string, verticalId: string, parent: typeof orgHierarchyNodes.$inferSelect) {
  const db = useDrizzle();
  await ensureHierarchyDatasetVocabulary(organizationId, verticalId);
  const values = await db.select().from(hierarchyDatasetVocabulary).where(and(
    eq(hierarchyDatasetVocabulary.organizationId, organizationId), eq(hierarchyDatasetVocabulary.verticalId, verticalId),
    eq(hierarchyDatasetVocabulary.active, true),
  ));
  const children = await db.select({ id: orgHierarchyNodes.id, name: orgHierarchyNodes.name }).from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.organizationId, organizationId), eq(orgHierarchyNodes.parentId, parent.id), eq(orgHierarchyNodes.nodeType, "dataset"),
  ));
  const existingNames = new Set(children.map((node) => node.name.toLocaleLowerCase()));
  const parentStorage = { folderId: parent.folderId, gdriveFolderId: parent.gdriveFolderId };
  let created = 0;
  for (const value of values.sort((a, b) => a.sortOrder - b.sortOrder)) {
    const name = value.label.trim();
    if (!name || existingNames.has(name.toLocaleLowerCase())) continue;
    const storage = await createHierarchyStorageFolder(user, name, parentStorage);
    const now = new Date();
    const [node] = await db.insert(orgHierarchyNodes).values({
      id: ulid(), organizationId, nodeType: "dataset", name, parentId: parent.id,
      ...storage, status: "active", metadata: { vocabularyValue: value.value }, createdBy: user.id,
      createdAt: now, updatedAt: now,
    }).returning();
    if (node.folderId) {
      await db.update(files).set({ hierarchyDatasetId: node.id }).where(and(
        eq(files.id, node.folderId), eq(files.organizationId, organizationId), isNull(files.deletedAt),
      ));
    }
    existingNames.add(name.toLocaleLowerCase());
    created += 1;
  }
  return created;
}

export async function seedVocabularyFoldersForVertical(user: any, organizationId: string, verticalId: string) {
  const db = useDrizzle();
  const containers = await db.select().from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.organizationId, organizationId), eq(orgHierarchyNodes.parentId, verticalId),
  ));
  let created = 0;
  for (const company of containers.filter((node) => node.nodeType === "company")) {
    created += await ensureDatasetFolderForContainer(user, organizationId, verticalId, company);
    const projects = await db.select().from(orgHierarchyNodes).where(and(
      eq(orgHierarchyNodes.organizationId, organizationId), eq(orgHierarchyNodes.parentId, company.id), eq(orgHierarchyNodes.nodeType, "project"),
    ));
    for (const project of projects) created += await ensureDatasetFolderForContainer(user, organizationId, verticalId, project);
  }
  return created;
}
