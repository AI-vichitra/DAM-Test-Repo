import { and, eq, inArray, isNull } from "drizzle-orm";
import { ulid } from "ulidx";
import { files, hierarchyDatasetVocabulary, orgHierarchyNodes } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { createHierarchyStorageFolder } from "~~/server/utils/hierarchyStorage";

/**
 * Standard data sets per vertical ("vocabulary").
 * - Projects get them automatically (new projects, and a name that is added
 *   or turned on later).
 * - Companies never get them automatically: the All assets panel offers the
 *   missing names as one-click suggestions.
 * A data set remembers which entry it came from (metadata.vocabularyValue),
 * so a renamed or moved data set still counts as present. Deleting or moving
 * one away records the entry in the container's metadata.removedVocabulary,
 * and nothing automatic re-creates it there.
 */

const DEFAULT_DATASETS = ["Brief", "Strategy", "Creative", "Work", "Reports", "Reference"];

type NodeRow = typeof orgHierarchyNodes.$inferSelect;
type VocabularyRow = typeof hierarchyDatasetVocabulary.$inferSelect;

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

export async function getActiveVocabulary(organizationId: string, verticalId: string): Promise<VocabularyRow[]> {
  await ensureHierarchyDatasetVocabulary(organizationId, verticalId);
  const rows = await useDrizzle().select().from(hierarchyDatasetVocabulary).where(and(
    eq(hierarchyDatasetVocabulary.organizationId, organizationId), eq(hierarchyDatasetVocabulary.verticalId, verticalId),
    eq(hierarchyDatasetVocabulary.active, true),
  ));
  return rows.sort((a, b) => a.sortOrder - b.sortOrder);
}

const metaOf = (node: { metadata?: unknown } | null | undefined) => ((node?.metadata as Record<string, any>) || {});
export const removedVocabularyOf = (container: { metadata?: unknown } | null | undefined) =>
  (Array.isArray(metaOf(container).removedVocabulary) ? metaOf(container).removedVocabulary : []).map(String);

/** True when the container already has this vocabulary entry (by origin or by name). */
const hasEntry = (children: Array<{ name: string; metadata?: unknown }>, value: VocabularyRow) =>
  children.some((child) => metaOf(child).vocabularyValue === value.value || child.name.toLocaleLowerCase() === value.label.trim().toLocaleLowerCase());

/** Vocabulary names a company/project does not have yet (company suggestions). */
export async function missingVocabularyFor(organizationId: string, verticalId: string, containerId: string) {
  const values = await getActiveVocabulary(organizationId, verticalId);
  const children = await useDrizzle().select({ name: orgHierarchyNodes.name, metadata: orgHierarchyNodes.metadata }).from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.organizationId, organizationId), eq(orgHierarchyNodes.parentId, containerId), eq(orgHierarchyNodes.nodeType, "dataset"),
  ));
  return values.filter((value) => value.label.trim() && !hasEntry(children, value)).map((value) => ({ value: value.value, label: value.label.trim() }));
}

/** Creates one data set (node + storage folder) under a company or project. */
export async function createDatasetNode(user: any, organizationId: string, parent: NodeRow, name: string, vocabularyValue?: string | null) {
  const db = useDrizzle();
  const storage = await createHierarchyStorageFolder(user, name, { folderId: parent.folderId, gdriveFolderId: parent.gdriveFolderId });
  const now = new Date();
  const [node] = await db.insert(orgHierarchyNodes).values({
    id: ulid(), organizationId, nodeType: "dataset", name, parentId: parent.id,
    ...storage, status: "active", metadata: vocabularyValue ? { vocabularyValue } : null, createdBy: user.id,
    createdAt: now, updatedAt: now,
  }).returning();
  if (node.folderId) {
    await db.update(files).set({ hierarchyDatasetId: node.id }).where(and(
      eq(files.id, node.folderId), eq(files.organizationId, organizationId), isNull(files.deletedAt),
    ));
  }
  // Re-adding an entry by hand clears an earlier deliberate removal.
  if (vocabularyValue && removedVocabularyOf(parent).includes(vocabularyValue)) {
    await db.update(orgHierarchyNodes).set({ metadata: { ...metaOf(parent), removedVocabulary: removedVocabularyOf(parent).filter((v) => v !== vocabularyValue) }, updatedAt: new Date() })
      .where(and(eq(orgHierarchyNodes.id, parent.id), eq(orgHierarchyNodes.organizationId, organizationId)));
  }
  return node;
}

/**
 * Adds the vocabulary data sets a project is missing. `onlyValue` limits it
 * to one entry (a name just added or turned on). Entries the admin removed
 * from this container on purpose are skipped. Companies are never seeded.
 */
export async function ensureDatasetFolderForContainer(user: any, organizationId: string, verticalId: string, parent: NodeRow, options: { onlyValue?: string } = {}) {
  if (parent.nodeType !== "project") return 0;
  const db = useDrizzle();
  const values = (await getActiveVocabulary(organizationId, verticalId)).filter((value) => !options.onlyValue || value.value === options.onlyValue);
  if (!values.length) return 0;
  const children = await db.select({ name: orgHierarchyNodes.name, metadata: orgHierarchyNodes.metadata }).from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.organizationId, organizationId), eq(orgHierarchyNodes.parentId, parent.id), eq(orgHierarchyNodes.nodeType, "dataset"),
  ));
  const removed = new Set(removedVocabularyOf(parent));
  let created = 0;
  for (const value of values) {
    const name = value.label.trim();
    if (!name || removed.has(value.value) || hasEntry(children, value)) continue;
    await createDatasetNode(user, organizationId, parent, name, value.value);
    children.push({ name, metadata: { vocabularyValue: value.value } });
    created += 1;
  }
  return created;
}

/** A vocabulary entry was added or turned on: create it in every project of the vertical. */
export async function seedVocabularyFoldersForVertical(user: any, organizationId: string, verticalId: string, onlyValue: string) {
  const db = useDrizzle();
  const companies = await db.select({ id: orgHierarchyNodes.id }).from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.organizationId, organizationId), eq(orgHierarchyNodes.parentId, verticalId), eq(orgHierarchyNodes.nodeType, "company"),
  ));
  if (!companies.length) return 0;
  const projects = await db.select().from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.organizationId, organizationId), eq(orgHierarchyNodes.nodeType, "project"),
    inArray(orgHierarchyNodes.parentId, companies.map((company) => company.id)),
  ));
  let created = 0;
  for (const project of projects) {
    if (project.status !== "active") continue;
    created += await ensureDatasetFolderForContainer(user, organizationId, verticalId, project, { onlyValue });
  }
  return created;
}

/** Records that a vocabulary data set left this container on purpose (deleted or moved away). */
export async function markVocabularyRemoved(organizationId: string, container: NodeRow | null | undefined, vocabularyValue: unknown) {
  if (!container) return;
  const value = typeof vocabularyValue === "string" ? vocabularyValue : "";
  const removed = removedVocabularyOf(container);
  const next = { ...metaOf(container), datasetsSeeded: true, ...(value && !removed.includes(value) ? { removedVocabulary: [...removed, value] } : {}) };
  await useDrizzle().update(orgHierarchyNodes).set({ metadata: next, updatedAt: new Date() })
    .where(and(eq(orgHierarchyNodes.id, container.id), eq(orgHierarchyNodes.organizationId, organizationId)));
}
