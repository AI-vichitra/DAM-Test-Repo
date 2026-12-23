import { and, eq, isNull } from "drizzle-orm";
import { files } from "~~/server/database/schema";
import { requireMinRole } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { getGDriveUploadAccess } from "~~/server/utils/gdrive-access";
import { listGDriveFolder } from "~~/server/utils/gdrive";

export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const orgId = (user as any).organizationId || "org_default";
  const localFolders = await useDrizzle().select({
    id: files.id,
    name: files.name,
    path: files.path,
    bucketName: files.bucketName,
  }).from(files).where(and(
    eq(files.organizationId, orgId),
    eq(files.type, "folder"),
    isNull(files.deletedAt),
  ));

  const gdriveFolders: Array<{ id: string; name: string; path: string; bucketName: string; storageProvider: "gdrive" }> = [];
  try {
    const access = await getGDriveUploadAccess(user);
    const rootId = access.connection.folderId;
    if (rootId) {
      const queue: Array<{ id: string; path: string; depth: number }> = [{ id: rootId, path: "", depth: 0 }];
      const visited = new Set<string>();
      while (queue.length && visited.size < 500) {
        const current = queue.shift()!;
        if (visited.has(current.id) || current.depth > 6) continue;
        visited.add(current.id);
        const children = await listGDriveFolder(access.token, current.id);
        for (const item of children) {
          if (item.mimeType !== "application/vnd.google-apps.folder") continue;
          const path = current.path ? `${current.path} / ${item.name}` : item.name;
          gdriveFolders.push({ id: item.id, name: item.name, path, bucketName: "org", storageProvider: "gdrive" });
          if (gdriveFolders.length >= 500) break;
          queue.push({ id: item.id, path, depth: current.depth + 1 });
        }
      }
    }
  } catch {
    // Local dataset linking remains available when Drive is not connected.
  }
  return [
    ...localFolders.map((folder) => ({ ...folder, storageProvider: "local" as const })),
    ...gdriveFolders,
  ];
});
