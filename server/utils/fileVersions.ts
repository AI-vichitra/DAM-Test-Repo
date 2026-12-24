import { createReadStream, createWriteStream, promises as fs } from "node:fs";
import { dirname } from "node:path";
import { pipeline } from "node:stream/promises";
import { and, eq } from "drizzle-orm";
import { ulid } from "ulidx";
import { fileVersions, files } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { copyBlob } from "~~/server/utils/blob";
import { hasOtherStorageReference } from "~~/server/utils/db";
import { getLocalDamStoragePath, localBlob } from "~~/server/utils/localBlob";

type FileRow = typeof files.$inferSelect;

/** Where a file's current bytes live in local DAM storage. */
export const currentStoragePath = (file: Pick<FileRow, "path" | "storagePath">) => file.storagePath || file.path;

/**
 * Copies the file's current content into `.versions/` and records it as a
 * prior version row, so history is never lost before the head changes.
 */
export async function archiveCurrentVersion(file: FileRow, organizationId: string, actorId: string, note = "") {
  const archivedPath = `.versions/${organizationId}/${file.id}/v${file.version || 1}-${ulid()}`;
  await copyBlob(currentStoragePath(file), archivedPath);
  await useDrizzle().insert(fileVersions).values({
    id: ulid(), organizationId, fileId: file.id, version: file.version || 1,
    storagePath: archivedPath, size: file.size, contentType: file.contentType,
    fileName: file.name, md5: file.md5, note, createdBy: actorId, createdAt: new Date(),
  });
  return archivedPath;
}

/**
 * Chooses where the new head content is written. Duplicate-content uploads
 * share one stored blob between records, so overwriting a shared blob in place
 * would silently change the other records. Shared blobs get a fresh head path.
 */
export async function resolveHeadPath(file: FileRow, organizationId: string, nextVersion: number) {
  const current = currentStoragePath(file);
  if (await hasOtherStorageReference(current, file.id)) {
    return `.versions/${organizationId}/${file.id}/head-v${nextVersion}-${ulid()}`;
  }
  return current;
}

async function moveLocalFile(sourceAbsPath: string, targetStoragePath: string) {
  const target = getLocalDamStoragePath(targetStoragePath);
  await fs.mkdir(dirname(target), { recursive: true });
  try {
    await fs.rename(sourceAbsPath, target);
  } catch (error: any) {
    if (error?.code !== "EXDEV" && error?.code !== "EEXIST" && error?.code !== "EPERM") throw error;
    await pipeline(createReadStream(sourceAbsPath), createWriteStream(target));
    await fs.unlink(sourceAbsPath).catch(() => undefined);
  }
}

/**
 * Makes new content the head version of an existing file: archives the
 * current head, writes the new bytes, and increments the version.
 * Provide the new content either as a temp file on disk or as a buffer.
 */
export async function addFileVersion(input: {
  file: FileRow;
  organizationId: string;
  actorId: string;
  content: { tempFile: string } | { buffer: Buffer };
  size: number;
  md5: string;
  contentType: string;
  note?: string;
}) {
  const { file, organizationId, actorId } = input;
  if (!await localBlob().head(currentStoragePath(file))) {
    throw createError({ status: 409, message: "Versioning is available only for files in Root local storage." });
  }
  await archiveCurrentVersion(file, organizationId, actorId, input.note || "");
  const nextVersion = (file.version || 1) + 1;
  const headPath = await resolveHeadPath(file, organizationId, nextVersion);
  if ("tempFile" in input.content) await moveLocalFile(input.content.tempFile, headPath);
  else await localBlob().put(headPath, input.content.buffer);
  const [updated] = await useDrizzle().update(files).set({
    size: input.size, contentType: input.contentType, md5: input.md5,
    version: nextVersion, storagePath: headPath, duplicateOfId: null, updatedAt: new Date(),
  }).where(and(eq(files.id, file.id), eq(files.organizationId, organizationId))).returning();
  return updated as FileRow;
}

/** Restores an archived version as a new head version (history is kept). */
export async function restoreFileVersion(input: {
  file: FileRow;
  version: typeof fileVersions.$inferSelect;
  organizationId: string;
  actorId: string;
}) {
  const { file, version, organizationId, actorId } = input;
  if (!await localBlob().head(currentStoragePath(file))) {
    throw createError({ status: 409, message: "Version restore is available only for files in Root local storage." });
  }
  await archiveCurrentVersion(file, organizationId, actorId);
  const nextVersion = (file.version || 1) + 1;
  const headPath = await resolveHeadPath(file, organizationId, nextVersion);
  await copyBlob(version.storagePath, headPath);
  const [updated] = await useDrizzle().update(files).set({
    size: version.size, contentType: version.contentType, md5: version.md5,
    version: nextVersion, storagePath: headPath, duplicateOfId: null, updatedAt: new Date(),
  }).where(and(eq(files.id, file.id), eq(files.organizationId, organizationId))).returning();
  return { file: updated as FileRow, version: nextVersion };
}
