import { and, eq, inArray, isNotNull, lt } from "drizzle-orm";
import { files, organizations, structureDeletions } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { deleteFiles } from "~~/server/utils/db";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

export const DEFAULT_TRASH_RETENTION_DAYS = 30;
export const DEFAULT_MAX_UPLOAD_BYTES = 5 * 1024 * 1024 * 1024;
export const MAX_ALLOWED_UPLOAD_BYTES = 50 * 1024 * 1024 * 1024;

export type OrgFileSettings = { trashRetentionDays: number; maxUploadBytes: number };

export async function getOrgFileSettings(organizationId: string): Promise<OrgFileSettings> {
  const [org] = await useDrizzle().select({
    trashRetentionDays: organizations.trashRetentionDays,
    maxUploadBytes: organizations.maxUploadBytes,
  }).from(organizations).where(eq(organizations.id, organizationId)).limit(1);
  return {
    trashRetentionDays: Number.isFinite(Number(org?.trashRetentionDays)) ? Number(org.trashRetentionDays) : DEFAULT_TRASH_RETENTION_DAYS,
    maxUploadBytes: Number(org?.maxUploadBytes) > 0 ? Number(org.maxUploadBytes) : DEFAULT_MAX_UPLOAD_BYTES,
  };
}

const formatBytes = (bytes: number) => {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${Number.isInteger(value) ? value : value.toFixed(1)} ${units[unit]}`;
};

/** Throws 413 when an upload is larger than the organization allows. */
export async function assertUploadSizeAllowed(organizationId: string, size: number) {
  if (!Number.isFinite(size) || size <= 0) return;
  const { maxUploadBytes } = await getOrgFileSettings(organizationId);
  if (size > maxUploadBytes) {
    throw createError({ status: 413, message: `This file is ${formatBytes(size)}; the largest upload allowed is ${formatBytes(maxUploadBytes)}.` });
  }
}

const lastPurgeRun = new Map<string, number>();

/**
 * Permanently deletes items that have been in Trash longer than the
 * organization's retention period. `force` skips the once-per-hour throttle.
 */
export async function purgeExpiredTrash(organizationId: string, bucketName: string, options: { force?: boolean; actorUserId?: string | null } = {}) {
  const now = Date.now();
  if (!options.force && now - (lastPurgeRun.get(organizationId) || 0) < 60 * 60 * 1000) return { purged: 0, skipped: true };
  lastPurgeRun.set(organizationId, now);
  const { trashRetentionDays } = await getOrgFileSettings(organizationId);
  if (trashRetentionDays <= 0) return { purged: 0, skipped: false };
  const cutoff = new Date(now - trashRetentionDays * 24 * 60 * 60 * 1000);
  const expired = await useDrizzle().select({ id: files.id }).from(files).where(and(
    eq(files.organizationId, organizationId),
    eq(files.bucketName, bucketName),
    isNotNull(files.deletedAt),
    lt(files.deletedAt, cutoff),
  ));
  // Structure levels deleted before the cutoff can no longer be restored.
  await useDrizzle().update(structureDeletions).set({ status: "purged" }).where(and(
    eq(structureDeletions.organizationId, organizationId),
    inArray(structureDeletions.status, ["deleted", "pending"]),
    lt(structureDeletions.deletedAt, cutoff),
  ));
  if (!expired.length) return { purged: 0, skipped: false };
  const ids = expired.map((row: { id: string }) => row.id);
  await deleteFiles(bucketName, ids, organizationId);
  await logOrganizationEvent({ organizationId, actorUserId: options.actorUserId || null, action: "trash_retention_purge", resourceType: "asset", details: { fileIds: ids, retentionDays: trashRetentionDays } });
  return { purged: ids.length, skipped: false };
}
