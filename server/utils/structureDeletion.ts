import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { ulid } from "ulidx";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import {
  assetShareLinks,
  collectionItems,
  files,
  organizations,
  orgHierarchyNodes,
  structureDeleteChallenges,
  structureDeletions,
  users,
} from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { deleteFiles, getFilesRecursive, restoreFiles } from "~~/server/utils/db";
import { refreshHierarchyDatasetAssignments } from "~~/server/utils/hierarchyDataset";
import { getOrgFileSettings } from "~~/server/utils/orgFileSettings";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";
import { escapeEmailText, sendSystemEmail } from "~~/server/utils/mailer";
import { markVocabularyRemoved, removedVocabularyOf } from "~~/server/utils/hierarchyVocabulary";

/**
 * Deleting a structure level (GitHub-style):
 * - nothing inside (no files): one confirmation, deleted at once;
 * - files inside: the admin types the name, then enters a 6-digit code sent
 *   to their own email address.
 * Either way the files go to Trash and the node rows are kept as a snapshot,
 * so the whole level can be restored until the Trash retention erases them.
 */

type NodeRow = typeof orgHierarchyNodes.$inferSelect;

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_AFTER_MS = 60 * 1000;
const MAX_CODES_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;
const CHUNK = 400;

const TYPE_LABEL: Record<string, string> = { vertical: "vertical", company: "company", project: "project", dataset: "data set" };
export const structureTypeLabel = (type: string) => TYPE_LABEL[type] || type;

const chunks = <T>(list: T[], size = CHUNK) => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

export const maskEmail = (email?: string | null) => {
  const value = String(email || "");
  const at = value.indexOf("@");
  if (at < 1) return value ? "****" : "";
  const local = value.slice(0, at);
  return `${local.slice(0, Math.min(2, local.length))}${"*".repeat(Math.max(4, local.length - 2))}${value.slice(at)}`;
};

const hashCode = (challengeId: string, code: string) =>
  createHash("sha256").update(`${challengeId}:${code}:${process.env.NUXT_SESSION_PASSWORD || ""}`).digest("hex");

const sameHash = (a: string, b: string) => {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
};

/** The node, everything below it (root first) and its display path. */
export async function getStructureSubtree(organizationId: string, nodeId: string) {
  const all = await useDrizzle().select().from(orgHierarchyNodes).where(eq(orgHierarchyNodes.organizationId, organizationId));
  const byId = new Map(all.map((node) => [node.id, node]));
  const node = byId.get(nodeId);
  if (!node) throw createError({ status: 404, message: "This structure item no longer exists." });
  const childrenOf = new Map<string, NodeRow[]>();
  for (const item of all) {
    if (!item.parentId) continue;
    childrenOf.set(item.parentId, [...(childrenOf.get(item.parentId) || []), item]);
  }
  const subtree: NodeRow[] = [];
  const queue: NodeRow[] = [node];
  const seen = new Set<string>();
  while (queue.length) {
    const current = queue.shift()!;
    if (seen.has(current.id)) continue;
    seen.add(current.id);
    subtree.push(current);
    queue.push(...(childrenOf.get(current.id) || []));
  }
  const pathNames: string[] = [];
  let cursor: NodeRow | undefined = node;
  const visited = new Set<string>();
  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id);
    pathNames.unshift(cursor.name);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  // Same-named items of the same type elsewhere: the full path must be typed.
  const ambiguous = all.some((item) => item.id !== node.id && item.nodeType === node.nodeType && item.name.toLowerCase() === node.name.toLowerCase());
  const confirmPhrase = ambiguous ? pathNames.join("/") : node.name;
  return { node, subtree, all, byId, pathNames, confirmPhrase };
}

type Subtree = Awaited<ReturnType<typeof getStructureSubtree>>;

/**
 * Every file and folder stored under the subtree's folders. A folder that a
 * node outside the subtree still uses (a dataset linked elsewhere) is left
 * alone, with everything inside it.
 */
async function collectSubtreeItems(organizationId: string, tree: Subtree) {
  const inSubtree = new Set(tree.subtree.map((node) => node.id));
  const outsideFolderIds = new Set(tree.all.filter((node) => !inSubtree.has(node.id) && node.folderId).map((node) => node.folderId!));
  const roots = [...new Set(tree.subtree.map((node) => node.folderId).filter(Boolean) as string[])].filter((id) => !outsideFolderIds.has(id));
  if (!roots.length) return { bucketName: "org", rows: [] as Array<{ id: string; type: string; size: number; deletedAt: Date | null; hierarchyDatasetId: string | null }>, rootFolderId: null as string | null };
  const [rootRow] = await useDrizzle().select({ bucketName: files.bucketName }).from(files).where(and(eq(files.organizationId, organizationId), inArray(files.id, roots))).limit(1);
  const bucketName = rootRow?.bucketName || "org";
  const allIds = await getFilesRecursive(bucketName, roots, organizationId);
  const nestedOutside = allIds.filter((id) => outsideFolderIds.has(id));
  const excluded = nestedOutside.length ? new Set(await getFilesRecursive(bucketName, nestedOutside, organizationId)) : new Set<string>();
  const ids = allIds.filter((id) => !excluded.has(id));
  const rows: Array<{ id: string; type: string; size: number; deletedAt: Date | null; hierarchyDatasetId: string | null }> = [];
  for (const part of chunks(ids)) {
    rows.push(...await useDrizzle().select({ id: files.id, type: files.type, size: files.size, deletedAt: files.deletedAt, hierarchyDatasetId: files.hierarchyDatasetId })
      .from(files).where(and(eq(files.organizationId, organizationId), inArray(files.id, part))));
  }
  const rootFolderId = tree.node.folderId && roots.includes(tree.node.folderId) ? tree.node.folderId : null;
  return { bucketName, rows, rootFolderId };
}

function summarize(tree: Subtree, rows: Awaited<ReturnType<typeof collectSubtreeItems>>["rows"]) {
  const active = rows.filter((row) => !row.deletedAt);
  const nodeFolderIds = new Set(tree.subtree.map((node) => node.folderId).filter(Boolean));
  const fileRows = active.filter((row) => row.type !== "folder");
  const below = tree.subtree.slice(1);
  return {
    active,
    fileRows,
    counts: {
      files: fileRows.length,
      folders: active.filter((row) => row.type === "folder" && !nodeFolderIds.has(row.id)).length,
      bytes: fileRows.reduce((sum, row) => sum + (Number(row.size) || 0), 0),
      companies: below.filter((node) => node.nodeType === "company").length,
      projects: below.filter((node) => node.nodeType === "project").length,
      datasets: below.filter((node) => node.nodeType === "dataset").length,
    },
  };
}

/** What a delete would remove, shown before anything happens. */
export async function buildStructureDeletePreview(user: any, organizationId: string, nodeId: string) {
  const tree = await getStructureSubtree(organizationId, nodeId);
  const items = await collectSubtreeItems(organizationId, tree);
  const { active, fileRows, counts } = summarize(tree, items.rows);
  const db = useDrizzle();
  const activeIds = active.map((row) => row.id);
  const now = Date.now();
  let shareLinks = 0;
  const collectionIds = new Set<string>();
  for (const part of chunks(activeIds)) {
    const links = await db.select({ expiresAt: assetShareLinks.expiresAt }).from(assetShareLinks).where(and(
      eq(assetShareLinks.organizationId, organizationId), inArray(assetShareLinks.resourceId, part), isNull(assetShareLinks.revokedAt),
    ));
    shareLinks += links.filter((link) => !link.expiresAt || new Date(link.expiresAt).getTime() > now).length;
  }
  for (const part of chunks(fileRows.map((row) => row.id))) {
    const rows = await db.select({ collectionId: collectionItems.collectionId }).from(collectionItems).where(inArray(collectionItems.fileId, part));
    rows.forEach((row) => collectionIds.add(row.collectionId));
  }
  const datasetName = new Map(tree.subtree.filter((node) => node.nodeType === "dataset").map((node) => {
    const parent = node.parentId ? tree.byId.get(node.parentId) : null;
    return [node.id, node.id === tree.node.id || !parent || parent.id === tree.node.id ? node.name : `${parent.name} / ${node.name}`];
  }));
  const perDataset = new Map<string, number>();
  for (const row of fileRows) {
    const key = row.hierarchyDatasetId && datasetName.has(row.hierarchyDatasetId) ? datasetName.get(row.hierarchyDatasetId)! : "Other folders";
    perDataset.set(key, (perDataset.get(key) || 0) + 1);
  }
  const { trashRetentionDays } = await getOrgFileSettings(organizationId);
  return {
    node: { id: tree.node.id, nodeType: tree.node.nodeType, name: tree.node.name, status: tree.node.status, folderId: tree.node.folderId },
    path: tree.pathNames.join(" / "),
    confirmPhrase: tree.confirmPhrase,
    counts: { ...counts, shareLinks, collections: collectionIds.size },
    byDataset: [...perDataset.entries()].map(([name, count]) => ({ name, files: count })).sort((a, b) => b.files - a.files).slice(0, 12),
    requiresVerification: counts.files > 0,
    email: maskEmail(user?.email),
    retentionDays: trashRetentionDays,
    driveOnly: !tree.node.folderId && !!tree.node.gdriveFolderId,
  };
}

const assertConfirmPhrase = (expected: string, typed: unknown) => {
  if (String(typed ?? "").trim() !== expected) {
    throw createError({ status: 400, message: `Type “${expected}” exactly to confirm.`, data: { status: "confirm_mismatch", confirmPhrase: expected } });
  }
};

/** Sends a one-time code to the signed-in admin's own email address. */
export async function createStructureDeleteChallenge(user: any, organizationId: string, nodeId: string, confirmName: unknown) {
  const tree = await getStructureSubtree(organizationId, nodeId);
  assertConfirmPhrase(tree.confirmPhrase, confirmName);
  if (!user?.email) throw createError({ status: 400, message: "Your account has no email address to send the code to." });
  const db = useDrizzle();
  const now = Date.now();
  const recent = (await db.select().from(structureDeleteChallenges).where(and(
    eq(structureDeleteChallenges.organizationId, organizationId), eq(structureDeleteChallenges.userId, user.id),
  )).orderBy(desc(structureDeleteChallenges.createdAt)).limit(20))
    .filter((row) => now - new Date(row.createdAt).getTime() < 60 * 60 * 1000);
  const last = recent[0];
  if (last && now - new Date(last.createdAt).getTime() < RESEND_AFTER_MS) {
    const retryAfter = Math.ceil((RESEND_AFTER_MS - (now - new Date(last.createdAt).getTime())) / 1000);
    throw createError({ status: 429, message: `Wait ${retryAfter} s before requesting another code.`, data: { status: "rate_limited", retryAfter } });
  }
  if (recent.length >= MAX_CODES_PER_HOUR) {
    throw createError({ status: 429, message: "Too many codes requested. Try again in an hour.", data: { status: "rate_limited" } });
  }
  // Only the newest code for this item works.
  await db.update(structureDeleteChallenges).set({ consumedAt: new Date(now) }).where(and(
    eq(structureDeleteChallenges.organizationId, organizationId), eq(structureDeleteChallenges.userId, user.id),
    eq(structureDeleteChallenges.nodeId, nodeId), isNull(structureDeleteChallenges.consumedAt),
  ));
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const id = ulid();
  const expiresAt = new Date(now + CODE_TTL_MS);
  await db.insert(structureDeleteChallenges).values({ id, organizationId, userId: user.id, nodeId, codeHash: hashCode(id, code), attempts: 0, expiresAt, createdAt: new Date(now) });

  const [org] = await db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, organizationId)).limit(1);
  const what = `${structureTypeLabel(tree.node.nodeType)} “${tree.node.name}”`;
  const path = tree.pathNames.join(" / ");
  const result = await sendSystemEmail({
    to: user.email,
    organizationName: org?.name,
    subject: `Your code to delete ${tree.node.name}: ${code}`,
    text: `Someone signed in as you asked to delete the ${what} (${path}) and the files in it.\n\nYour confirmation code: ${code}\n\nThe code expires in 10 minutes. If this wasn't you, don't share the code and tell your workspace owner.`,
    html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0f172a;line-height:1.5"><p>Someone signed in as you asked to delete the ${escapeEmailText(what)} (<strong>${escapeEmailText(path)}</strong>) and the files in it.</p><p>Your confirmation code:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px;margin:8px 0">${code}</p><p style="color:#64748b">The code expires in 10 minutes. If this wasn't you, don't share the code and tell your workspace owner.</p></div>`,
  });
  let delivery: "email" | "dev_console" = "email";
  if (!result.sent) {
    if (!result.configured && import.meta.dev) {
      // Local development without SMTP only; never in a production build.
      delivery = "dev_console";
      console.info(`[structure-delete] SMTP is not configured. Code for deleting ${path}: ${code}`);
    } else {
      await db.update(structureDeleteChallenges).set({ consumedAt: new Date() }).where(eq(structureDeleteChallenges.id, id));
      throw createError({ status: result.configured ? 502 : 503, message: result.configured ? "The code email could not be sent. Try again." : "Email is not configured, so deletion cannot be verified." });
    }
  }
  return {
    challengeId: id,
    expiresAt: expiresAt.toISOString(),
    sentTo: maskEmail(user.email),
    delivery,
    resendAfter: RESEND_AFTER_MS / 1000,
    ...(import.meta.dev && process.env.DAM_DEV_EXPOSE_DELETE_CODE === "1" ? { devCode: code } : {}),
  };
}

async function consumeChallenge(user: any, organizationId: string, nodeId: string, challengeId: unknown, code: unknown) {
  const db = useDrizzle();
  const id = String(challengeId || "");
  const typed = String(code ?? "").trim();
  const [row] = id ? await db.select().from(structureDeleteChallenges).where(and(
    eq(structureDeleteChallenges.id, id), eq(structureDeleteChallenges.organizationId, organizationId),
    eq(structureDeleteChallenges.userId, user.id), eq(structureDeleteChallenges.nodeId, nodeId),
  )).limit(1) : [];
  const invalid = (message: string) => createError({ status: 400, message, data: { status: "code_invalid" } });
  if (!row || row.consumedAt) throw invalid("This code is no longer valid. Request a new code.");
  if (new Date(row.expiresAt).getTime() < Date.now()) throw invalid("This code has expired. Request a new code.");
  if (row.attempts >= MAX_ATTEMPTS) throw invalid("Too many wrong codes. Request a new code.");
  if (!/^\d{6}$/.test(typed) || !sameHash(hashCode(row.id, typed), row.codeHash)) {
    const attempts = row.attempts + 1;
    await db.update(structureDeleteChallenges).set({ attempts, ...(attempts >= MAX_ATTEMPTS ? { consumedAt: new Date() } : {}) }).where(eq(structureDeleteChallenges.id, row.id));
    throw invalid(attempts >= MAX_ATTEMPTS ? "Too many wrong codes. Request a new code." : `Wrong code. ${MAX_ATTEMPTS - attempts} attempt${MAX_ATTEMPTS - attempts === 1 ? "" : "s"} left.`);
  }
  const used = await db.update(structureDeleteChallenges).set({ consumedAt: new Date() })
    .where(and(eq(structureDeleteChallenges.id, row.id), isNull(structureDeleteChallenges.consumedAt))).returning({ id: structureDeleteChallenges.id });
  if (!used.length) throw invalid("This code is no longer valid. Request a new code.");
}

/** Deletes a structure level; files go to Trash and the level stays restorable. */
export async function deleteStructureNode(user: any, organizationId: string, nodeId: string, body: { confirmName?: unknown; challengeId?: unknown; code?: unknown }, options: { reason?: string } = {}) {
  const tree = await getStructureSubtree(organizationId, nodeId);
  const items = await collectSubtreeItems(organizationId, tree);
  const { active, counts } = summarize(tree, items.rows);
  const verified = counts.files > 0;
  if (verified) {
    if (!body.challengeId || !body.code) {
      throw createError({ status: 403, message: `${tree.node.name} still holds ${counts.files} file${counts.files === 1 ? "" : "s"}. Confirm with the code sent to your email.`, data: { status: "verification_required" } });
    }
    assertConfirmPhrase(tree.confirmPhrase, body.confirmName);
    await consumeChallenge(user, organizationId, nodeId, body.challengeId, body.code);
  }
  const db = useDrizzle();
  const deletionId = ulid();
  const deletedAt = new Date();
  const activeIds = active.map((row) => row.id);
  const path = tree.pathNames.join(" / ");
  await db.insert(structureDeletions).values({
    id: deletionId,
    organizationId,
    rootNodeId: tree.node.id,
    nodeType: tree.node.nodeType,
    name: tree.node.name,
    path,
    parentId: tree.node.parentId,
    bucketName: items.bucketName,
    rootFolderId: items.rootFolderId,
    nodesJson: JSON.stringify(tree.subtree),
    fileIdsJson: JSON.stringify(activeIds),
    countsJson: JSON.stringify(counts),
    status: "pending",
    deletedBy: user.id,
    deletedAt,
  });
  // Files first: if this fails part-way, the nodes still exist and the
  // pending record lists what was moved to Trash.
  for (const part of chunks(activeIds)) {
    await deleteFiles(items.bucketName, part, organizationId, { exact: true, trashOnly: true });
  }
  for (const part of chunks(tree.subtree.map((node) => node.id))) {
    await db.delete(orgHierarchyNodes).where(and(eq(orgHierarchyNodes.organizationId, organizationId), inArray(orgHierarchyNodes.id, part)));
  }
  // A deliberately deleted data set must not be re-added automatically.
  if (tree.node.nodeType === "dataset" && tree.node.parentId) {
    await markVocabularyRemoved(organizationId, tree.byId.get(tree.node.parentId), (tree.node.metadata as any)?.vocabularyValue);
  }
  await db.update(structureDeletions).set({ status: "deleted" }).where(eq(structureDeletions.id, deletionId));
  await logOrganizationEvent({
    organizationId, actorUserId: user.id === "system" ? null : user.id, action: `${tree.node.nodeType}_delete`, resourceType: tree.node.nodeType,
    resourceId: tree.node.id, resourceName: tree.node.name,
    details: { deletionId, path, verified, ...counts, ...(options.reason ? { reason: options.reason } : {}) },
  });
  const { trashRetentionDays } = await getOrgFileSettings(organizationId);
  const restorableUntil = trashRetentionDays > 0 ? new Date(deletedAt.getTime() + trashRetentionDays * 24 * 60 * 60 * 1000) : null;
  if (verified && user.email) {
    const what = `${structureTypeLabel(tree.node.nodeType)} “${tree.node.name}”`;
    const until = restorableUntil ? restorableUntil.toUTCString() : "until it is erased";
    sendSystemEmail({
      to: user.email,
      subject: `You deleted ${tree.node.name}`,
      text: `You deleted the ${what} (${path}) with ${counts.files} file(s). They are in Trash and the whole ${structureTypeLabel(tree.node.nodeType)} can be restored from Governance & Admin → Structure → Recently deleted until ${until}.`,
      html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0f172a;line-height:1.5"><p>You deleted the ${escapeEmailText(what)} (<strong>${escapeEmailText(path)}</strong>) with ${counts.files} file(s).</p><p>They are in Trash and the whole ${escapeEmailText(structureTypeLabel(tree.node.nodeType))} can be restored from <strong>Governance &amp; Admin → Structure → Recently deleted</strong> until ${escapeEmailText(until)}.</p></div>`,
    }).catch(() => undefined);
  }
  return { deleted: true, id: tree.node.id, deletionId, counts, restorableUntil: restorableUntil?.toISOString() || null };
}

/** Recently deleted structure levels that can still be restored. */
export async function listStructureDeletions(organizationId: string) {
  const db = useDrizzle();
  const rows = await db.select().from(structureDeletions).where(and(
    eq(structureDeletions.organizationId, organizationId), inArray(structureDeletions.status, ["deleted", "pending"]),
  )).orderBy(desc(structureDeletions.deletedAt)).limit(100);
  const userIds = [...new Set(rows.map((row) => row.deletedBy))];
  const people = userIds.length ? await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, userIds)) : [];
  const personById = new Map(people.map((person) => [person.id, person]));
  const { trashRetentionDays } = await getOrgFileSettings(organizationId);
  return rows.map((row) => {
    const deletedAt = new Date(row.deletedAt);
    const person = personById.get(row.deletedBy);
    return {
      id: row.id,
      nodeType: row.nodeType,
      name: row.name,
      path: row.path,
      status: row.status,
      counts: JSON.parse(row.countsJson || "{}"),
      deletedAt: deletedAt.toISOString(),
      deletedBy: person ? { id: person.id, name: person.name || person.email, email: person.email } : { id: row.deletedBy, name: row.deletedBy === "system" ? "System (automatic cleanup)" : "Unknown", email: null },
      purgeAt: trashRetentionDays > 0 ? new Date(deletedAt.getTime() + trashRetentionDays * 24 * 60 * 60 * 1000).toISOString() : null,
    };
  });
}

/** Puts a deleted level back: its nodes, folders and files, in place. */
export async function restoreStructureDeletion(user: any, organizationId: string, deletionId: string) {
  const db = useDrizzle();
  const [record] = await db.select().from(structureDeletions).where(and(eq(structureDeletions.id, deletionId), eq(structureDeletions.organizationId, organizationId))).limit(1);
  if (!record) throw createError({ status: 404, message: "This deletion no longer exists." });
  if (record.status === "restored") throw createError({ status: 409, message: `${record.name} has already been restored.` });
  if (record.status === "purged") throw createError({ status: 409, message: `${record.name} can no longer be restored: its files were erased from Trash.` });
  const nodes = JSON.parse(record.nodesJson || "[]") as Array<Record<string, any>>;
  const root = nodes[0];
  if (!root) throw createError({ status: 409, message: "Nothing to restore." });
  const label = structureTypeLabel(record.nodeType);
  const parentPath = record.path.split(" / ").slice(0, -1).join(" / ");
  if (record.parentId) {
    const [parent] = await db.select({ id: orgHierarchyNodes.id }).from(orgHierarchyNodes).where(and(eq(orgHierarchyNodes.id, record.parentId), eq(orgHierarchyNodes.organizationId, organizationId))).limit(1);
    if (!parent) throw createError({ status: 409, message: `Restore “${parentPath}” first: ${record.name} belongs to it.` });
  }
  const siblings = await db.select({ id: orgHierarchyNodes.id, name: orgHierarchyNodes.name }).from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.organizationId, organizationId), eq(orgHierarchyNodes.nodeType, record.nodeType),
    record.parentId ? eq(orgHierarchyNodes.parentId, record.parentId) : isNull(orgHierarchyNodes.parentId),
  ));
  if (siblings.some((item) => item.name.toLowerCase() === record.name.toLowerCase())) {
    throw createError({ status: 409, message: `A ${label} named “${record.name}” already exists${parentPath ? ` in ${parentPath}` : ""}. Rename or delete it first.` });
  }
  if (record.rootFolderId) {
    const [folder] = await db.select({ path: files.path, deletedAt: files.deletedAt }).from(files).where(and(eq(files.id, record.rootFolderId), eq(files.organizationId, organizationId))).limit(1);
    if (!folder) throw createError({ status: 409, message: `${record.name} can no longer be restored: its files were erased from Trash.` });
    if (folder.deletedAt) {
      const [clash] = await db.select({ id: files.id }).from(files).where(and(eq(files.organizationId, organizationId), eq(files.path, folder.path), isNull(files.deletedAt))).limit(1);
      if (clash) throw createError({ status: 409, message: `A folder already exists at ${folder.path}. Rename or move it first.` });
    }
  }
  const fileIds = JSON.parse(record.fileIdsJson || "[]") as string[];
  let restored = 0;
  for (const part of chunks(fileIds)) {
    const result = await restoreFiles(record.bucketName, part, organizationId, { exact: true });
    restored += result.restored || 0;
  }
  const existing = new Set((await db.select({ id: orgHierarchyNodes.id }).from(orgHierarchyNodes).where(eq(orgHierarchyNodes.organizationId, organizationId))).map((row) => row.id));
  const rows = nodes.filter((node) => !existing.has(node.id)).map((node) => ({
    ...node,
    organizationId,
    createdAt: node.createdAt ? new Date(node.createdAt) : new Date(),
    updatedAt: new Date(),
  }));
  for (const part of chunks(rows, 100)) {
    await db.insert(orgHierarchyNodes).values(part as any);
  }
  // A restored standard data set is no longer "removed" from its parent.
  const vocabularyValue = record.nodeType === "dataset" ? (root.metadata as any)?.vocabularyValue : null;
  if (vocabularyValue && record.parentId) {
    const [parent] = await db.select().from(orgHierarchyNodes).where(and(eq(orgHierarchyNodes.id, record.parentId), eq(orgHierarchyNodes.organizationId, organizationId))).limit(1);
    if (parent && removedVocabularyOf(parent).includes(vocabularyValue)) {
      await db.update(orgHierarchyNodes).set({ metadata: { ...((parent.metadata as Record<string, unknown>) || {}), removedVocabulary: removedVocabularyOf(parent).filter((v) => v !== vocabularyValue) }, updatedAt: new Date() })
        .where(eq(orgHierarchyNodes.id, parent.id));
    }
  }
  await refreshHierarchyDatasetAssignments(organizationId);
  await db.update(structureDeletions).set({ status: "restored", restoredBy: user.id, restoredAt: new Date() }).where(eq(structureDeletions.id, record.id));
  await logOrganizationEvent({
    organizationId, actorUserId: user.id, action: `${record.nodeType}_restore`, resourceType: record.nodeType,
    resourceId: record.rootNodeId, resourceName: record.name, details: { deletionId: record.id, path: record.path, files: restored, nodes: rows.length },
  });
  return { restored: true, id: record.rootNodeId, name: record.name, nodes: rows.length, files: restored };
}

/**
 * Items deleted with a structure level are restored or erased with it, not
 * one by one from Trash, so a later restore is never left incomplete.
 */
export async function assertNotInStructureDeletion(organizationId: string, bucketName: string, ids: string[], action: "restore" | "erase") {
  if (!ids.length) return;
  const records = await useDrizzle().select({ name: structureDeletions.name, nodeType: structureDeletions.nodeType, fileIdsJson: structureDeletions.fileIdsJson })
    .from(structureDeletions).where(and(eq(structureDeletions.organizationId, organizationId), inArray(structureDeletions.status, ["deleted", "pending"])));
  if (!records.length) return;
  const selected = new Set(await getFilesRecursive(bucketName, ids, organizationId));
  for (const record of records) {
    const owned = JSON.parse(record.fileIdsJson || "[]") as string[];
    if (!owned.some((id) => selected.has(id))) continue;
    const what = `${structureTypeLabel(record.nodeType)} “${record.name}”`;
    throw createError({
      status: 409,
      message: action === "restore"
        ? `These items were deleted with the ${what}. Restore it from Governance & Admin → Structure → Recently deleted.`
        : `These items were deleted with the ${what}. They are erased automatically when the Trash retention ends, or restore the ${structureTypeLabel(record.nodeType)} from Structure → Recently deleted.`,
      data: { status: "structure_deleted" },
    });
  }
}
