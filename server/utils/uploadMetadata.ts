import { and, eq, isNull, ne } from "drizzle-orm";
import { files } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";

export type UploadMetadata = { description: string; tags: string[]; sourceFileId: string | null };

const pick = (query: Record<string, any>, headers: Record<string, any>, key: string, header: string) =>
  String(query[key] ?? headers[header] ?? "").trim();

/**
 * DAM_V2 upload fields: a free-text description (up to 1000 characters; it
 * never affects the file name), comma-separated tags, and an optional "exported from" source
 * file that the new asset is linked to instead of being versioned.
 */
export async function readUploadMetadata(organizationId: string, query: Record<string, any>, headers: Record<string, any> = {}): Promise<UploadMetadata> {
  let description = pick(query, headers, "description", "x-description");
  try { description = decodeURIComponent(description); } catch { /* already plain */ }
  if (description.length > 1000) throw createError({ status: 400, message: "The description can be at most 1000 characters." });

  let rawTags = pick(query, headers, "tags", "x-tags");
  try { rawTags = decodeURIComponent(rawTags); } catch { /* already plain */ }
  const tags = [...new Set(rawTags.split(",").map((tag) => tag.trim().toLowerCase()).filter(Boolean))];
  if (tags.length > 20) throw createError({ status: 400, message: "Use at most 20 tags." });
  if (tags.some((tag) => tag.length > 40)) throw createError({ status: 400, message: "Each tag can be at most 40 characters." });

  const sourceFileId = pick(query, headers, "sourceFileId", "x-source-file-id") || null;
  if (sourceFileId) {
    const [source] = await useDrizzle().select({ id: files.id }).from(files).where(and(
      eq(files.id, sourceFileId), eq(files.organizationId, organizationId),
      isNull(files.deletedAt), ne(files.type, "folder"),
    )).limit(1);
    if (!source) throw createError({ status: 404, message: "The source file to link this export to was not found." });
  }
  return { description, tags, sourceFileId };
}
