import { and, eq, inArray, isNull } from "drizzle-orm";
import { ulid } from "ulidx";
import { files } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { getFilesRecursive } from "~~/server/utils/db";
import { resolveHierarchyNamingTarget } from "~~/server/utils/hierarchyNaming";
import { DEFAULT_NAMING_TEMPLATE, renameForLocation, validateHierarchyFileName, type NamingContext, type NamingRule } from "~~/shared/utils/hierarchy-naming";

type Place = { context: NamingContext; rule: NamingRule; enforce: boolean };
export type PlannedRename = { id: string; parentId: string; oldName: string; newName: string };
type Item = { id: string; name: string; type: string; parentId: string | null; hierarchyDatasetId?: string | null };

/** The naming rule and location of a folder inside a data set; null outside one. */
export async function namingPlace(organizationId: string, parentId: string | null | undefined, datasetId?: string | null): Promise<Place | null> {
  const target = await resolveHierarchyNamingTarget(organizationId, parentId, datasetId);
  if (!target) return null;
  return {
    context: target.context,
    rule: target.rule || { template: DEFAULT_NAMING_TEMPLATE, maxDescriptionLen: 60 },
    enforce: !!target.rule?.enforce,
  };
}

const key = (name: string) => name.toLowerCase();

/** Adds -2, -3 … to the name part until the name is free in its folder. */
export function uniqueName(build: (suffix: string) => string, taken: Set<string>, current?: string) {
  let name = build("");
  for (let n = 2; taken.has(key(name)) && name !== current && n < 1000; n++) name = build(`-${n}`);
  return name;
}

export async function siblingNames(organizationId: string, bucket: string, parentId: string, excludeIds: string[]) {
  const rows = await useDrizzle().select({ id: files.id, name: files.name }).from(files).where(and(
    eq(files.organizationId, organizationId), eq(files.bucketName, bucket), eq(files.parentId, parentId), isNull(files.deletedAt),
  ));
  return new Set(rows.filter((row) => !excludeIds.includes(row.id)).map((row) => key(row.name)));
}

/**
 * Names files get when `item` moves into `destinationId`. A file is renamed
 * when the destination is a data set and either its rule is enforced or the
 * file's name already followed the rule where it was. Files that would keep
 * their name are left out.
 */
export async function planMoveRenames(organizationId: string, bucket: string, item: Item, destinationId: string): Promise<PlannedRename[]> {
  const to = await namingPlace(organizationId, destinationId);
  if (!to) return [];
  const fromCache = new Map<string, Place | null>();
  const fromPlace = async (row: Item) => {
    const cacheKey = `${row.hierarchyDatasetId || ""}|${row.hierarchyDatasetId ? "" : row.parentId}`;
    if (!fromCache.has(cacheKey)) fromCache.set(cacheKey, await namingPlace(organizationId, row.parentId, row.hierarchyDatasetId));
    return fromCache.get(cacheKey)!;
  };

  let rows: Item[];
  if (item.type !== "folder") rows = [item];
  else {
    const ids = await getFilesRecursive(bucket, [item.id], organizationId);
    rows = ids.length ? await useDrizzle().select({ id: files.id, name: files.name, type: files.type, parentId: files.parentId, hierarchyDatasetId: files.hierarchyDatasetId })
      .from(files).where(and(eq(files.organizationId, organizationId), inArray(files.id, ids), isNull(files.deletedAt))) as Item[] : [];
  }

  const takenByParent = new Map<string, Set<string>>();
  if (item.type !== "folder") takenByParent.set(destinationId, await siblingNames(organizationId, bucket, destinationId, [item.id]));
  else for (const row of rows) {
    if (row.id === item.id) continue;
    const parent = String(row.parentId);
    if (!takenByParent.has(parent)) takenByParent.set(parent, new Set());
    takenByParent.get(parent)!.add(key(row.name));
  }

  const plan: PlannedRename[] = [];
  for (const row of rows) {
    if (row.type === "folder") continue;
    const from = await fromPlace(row);
    const followedRule = !!from && validateHierarchyFileName(row.name, from.context, from.rule).valid;
    if (!to.enforce && !followedRule) continue;
    const parentId = item.type === "folder" ? String(row.parentId) : destinationId;
    const taken = takenByParent.get(parentId) || new Set<string>();
    taken.delete(key(row.name));
    const newName = uniqueName((suffix) => renameForLocation({ fileName: row.name, from, to, suffix }), taken, row.name);
    taken.add(key(newName));
    takenByParent.set(parentId, taken);
    if (newName !== row.name) plan.push({ id: row.id, parentId, oldName: row.name, newName });
  }
  return plan;
}

/** "org/Real Estate/Emaar/Aurora" → "Real Estate › Emaar › Aurora". */
export const readablePath = (path?: string | null) => String(path || "").split("/").filter(Boolean).slice(1).join(" › ") || "All assets";

// ---- Undo for a move: kept in memory for a few minutes, only for the person who moved. ----
type UndoEntry = { userId: string; organizationId: string; bucket: string; itemId: string; fromParentId: string; renames: { id: string; oldName: string }[]; expires: number };
const undoStore = new Map<string, UndoEntry>();
const UNDO_MS = 5 * 60 * 1000;

export function rememberMoveForUndo(entry: Omit<UndoEntry, "expires">) {
  const now = Date.now();
  for (const [token, value] of undoStore) if (value.expires < now) undoStore.delete(token);
  const token = ulid();
  undoStore.set(token, { ...entry, expires: now + UNDO_MS });
  return token;
}

export function takeMoveUndo(token: string, userId: string, organizationId: string) {
  const entry = undoStore.get(token);
  if (!entry || entry.expires < Date.now() || entry.userId !== userId || entry.organizationId !== organizationId) return null;
  undoStore.delete(token);
  return entry;
}
