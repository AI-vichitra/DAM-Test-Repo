import { eq, and } from "drizzle-orm";
import { gdriveFolders } from "../database/schema";
import { useDrizzle } from "./drizzle";
import {
  GoogleOAuthRefreshError,
  refreshGoogleOAuthAccessToken,
} from "./googleOAuthRefresh";

export interface GDriveItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  createdTime?: string;
  modifiedTime?: string;
  md5Checksum?: string;
  parents?: string[];
  trashed?: boolean;
  shortcutDetails?: { targetId: string; targetMimeType?: string };
}

export async function getGDriveItem(
  accessToken: string,
  itemId: string,
): Promise<GDriveItem> {
  try {
    return await $fetch<GDriveItem>(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(itemId)}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        query: {
          fields: "id,name,mimeType,parents,trashed,shortcutDetails",
        },
        timeout: 15000,
      },
    );
  } catch (err: any) {
    throw createError({ status: 404, message: "Google Drive folder was not found." });
  }
}

export async function getAuthorizedGDriveFolder(
  accessToken: string,
  folderId: string,
  allowedRootIds: Set<string>,
): Promise<GDriveItem & { path: string; authorizedRootId: string }> {
  if (!folderId || allowedRootIds.size === 0) {
    throw createError({ status: 403, message: "Upload folder is not authorized." });
  }

  const queue: Array<{ id: string; trail: GDriveItem[] }> = [{ id: folderId, trail: [] }];
  const visited = new Set<string>();

  while (queue.length > 0 && visited.size < 200) {
    const current = queue.shift()!;
    if (visited.has(current.id)) continue;
    visited.add(current.id);

    const item = await getGDriveItem(accessToken, current.id);
    const effectiveMimeType = item.shortcutDetails?.targetMimeType || item.mimeType;
    if (item.trashed || (current.id === folderId && effectiveMimeType !== "application/vnd.google-apps.folder")) {
      throw createError({ status: 409, message: "The selected upload destination is not an active folder." });
    }

    const trail = [...current.trail, item];
    if (allowedRootIds.has(item.id)) {
      return {
        ...trail[0]!,
        path: [...trail].reverse().map(part => part.name).join(" / "),
        authorizedRootId: item.id,
      };
    }

    for (const parentId of item.parents || []) {
      if (!visited.has(parentId)) queue.push({ id: parentId, trail });
    }
  }

  throw createError({ status: 403, message: "Upload folder is not authorized." });
}

/**
 * Gets a valid Google Drive access token for the given user.
 * If expired, refreshes it using the stored refresh token.
 */
export async function getGDriveAccessToken(userId: string): Promise<string> {
  const db = useDrizzle();
  let connections = await db
    .select()
    .from(gdriveFolders)
    .where(eq(gdriveFolders.userId, userId));

  if (!connections || connections.length === 0) {
    // Try finding by organization of this user
    const [u] = await db.select().from(users).where(eq(users.id, userId));
    if (u?.organizationId) {
      connections = await db
        .select()
        .from(gdriveFolders)
        .where(eq(gdriveFolders.organizationId, u.organizationId));
    }
  }

  if (!connections || connections.length === 0) {
    // Fallback: any connection
    connections = await db.select().from(gdriveFolders).limit(1);
  }

  if (!connections || connections.length === 0) {
    throw createError({ status: 401, message: "Google Drive is not connected." });
  }

  const conn = connections[0];
  const now = Date.now();
  
  // Refresh if token is expired or expires in less than 5 minutes
  if (conn.expiresAt - now < 5 * 60 * 1000) {
    if (!conn.refreshToken) {
      throw createError({ status: 401, message: "Google Drive refresh token is missing. Please reconnect." });
    }

    const config = useRuntimeConfig();
    const clientId = config.public.oauth?.google?.clientId || process.env.NUXT_OAUTH_GOOGLE_CLIENT_ID;
    const clientSecret = config.oauth?.google?.clientSecret || process.env.NUXT_OAUTH_GOOGLE_CLIENT_SECRET;

    try {
      const response = await refreshGoogleOAuthAccessToken({
        clientId: clientId || "",
        clientSecret: clientSecret || "",
        refreshToken: conn.refreshToken,
        fetchToken: (url, options) => $fetch(url, options),
      });

      const newAccessToken = response.access_token;
      const newExpiresAt = Date.now() + response.expires_in * 1000;

      await db
        .update(gdriveFolders)
        .set({
          accessToken: newAccessToken,
          expiresAt: newExpiresAt,
          updatedAt: new Date(),
        })
        .where(eq(gdriveFolders.id, conn.id));

      return newAccessToken;
    } catch (err: any) {
      console.error("Failed to refresh Google Drive token:", err);
      const reconnectRequired = err instanceof GoogleOAuthRefreshError && err.reconnectRequired;
      throw createError({
        status: reconnectRequired ? 401 : 503,
        message: reconnectRequired
          ? "Google Drive session expired. Please reconnect."
          : "Google Drive is temporarily unavailable. Please try again.",
      });
    }
  }

  return conn.accessToken;
}

/**
 * Normalizes a Google Drive folder ID, extracting the clean ID if stored as a JSON string.
 */
export function normalizeGDriveFolderId(folderId?: string | null): string {
  if (!folderId || folderId === "root") return "root";
  const trimmed = String(folderId).trim();
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed) && parsed.length > 0 && parsed[0]?.id) {
        return String(parsed[0].id).trim();
      }
    } catch {}
  }
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed?.id) return String(parsed.id).trim();
    } catch {}
  }
  return trimmed;
}

/**
 * Lists the contents of a specific folder in Google Drive.
 */
export async function listGDriveFolder(
  accessToken: string,
  folderId: string
): Promise<GDriveItem[]> {
  try {
    const cleanFolderId = normalizeGDriveFolderId(folderId);
    let targetFolderId = cleanFolderId;
    if (cleanFolderId && cleanFolderId !== "root") {
      try {
        const item = await getGDriveItem(accessToken, cleanFolderId);
        if (item.mimeType === "application/vnd.google-apps.shortcut" && item.shortcutDetails?.targetId) {
          targetFolderId = item.shortcutDetails.targetId;
        }
      } catch (e) {
        // Fallback to original folderId if item metadata lookup fails
      }
    }

    const q = `'${targetFolderId}' in parents and trashed = false`;
    const response = await $fetch<{ files: GDriveItem[] }>(
      "https://www.googleapis.com/drive/v3/files",
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        query: {
          q,
          fields: "files(id, name, mimeType, size, createdTime, modifiedTime, md5Checksum, shortcutDetails(targetId,targetMimeType))",
          orderBy: "folder,name",
          pageSize: 100,
        },
        timeout: 15000,
      }
    );
    return response.files || [];
  } catch (err: any) {
    console.error("Google Drive API list folder failed:", err?.data || err);
    throw createError({ status: 502, message: "Failed to list Google Drive folder contents." });
  }
}

/** List every Drive descendant under a shared folder, following Drive pagination. */
export async function listGDriveTree(accessToken: string, rootFolderId: string, cap = 5000): Promise<GDriveItem[]> {
  const queue = [normalizeGDriveFolderId(rootFolderId)];
  const visitedFolders = new Set<string>();
  const items: GDriveItem[] = [];
  while (queue.length && items.length < cap) {
    const folderId = queue.shift()!;
    if (visitedFolders.has(folderId)) continue;
    visitedFolders.add(folderId);
    let pageToken: string | undefined;
    do {
      const page = await $fetch<{ files?: GDriveItem[]; nextPageToken?: string }>("https://www.googleapis.com/drive/v3/files", {
        headers: { Authorization: `Bearer ${accessToken}` },
        query: { q: `'${folderId}' in parents and trashed = false`, fields: "nextPageToken,files(id,name,mimeType,size,modifiedTime,md5Checksum,parents,shortcutDetails(targetId,targetMimeType))", pageSize: 1000, pageToken },
        timeout: 20000,
      });
      for (const item of page.files || []) {
        items.push(item);
        if (item.mimeType === "application/vnd.google-apps.folder" && items.length < cap) queue.push(item.id);
      }
      pageToken = page.nextPageToken;
    } while (pageToken && items.length < cap);
  }
  return items;
}

/** Verify the candidate Drive item is the shared folder or one of its descendants. */
export async function isGDriveDescendant(accessToken: string, candidateId: string, rootFolderId: string): Promise<boolean> {
  const root = normalizeGDriveFolderId(rootFolderId);
  let cursorId = normalizeGDriveFolderId(candidateId);
  const visited = new Set<string>();
  while (cursorId && !visited.has(cursorId) && visited.size < 200) {
    if (cursorId === root) return true;
    visited.add(cursorId);
    try {
      const item = await getGDriveItem(accessToken, cursorId);
      cursorId = item.parents?.[0] || "";
    } catch { return false; }
  }
  return false;
}

/**
 * Creates a subfolder in Google Drive.
 */
export async function createGDriveFolder(
  accessToken: string,
  parentFolderId: string,
  folderName: string
): Promise<GDriveItem> {
  try {
    const response = await $fetch<GDriveItem>(
      "https://www.googleapis.com/drive/v3/files",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: {
          name: folderName,
          mimeType: "application/vnd.google-apps.folder",
          parents: [parentFolderId],
        },
      }
    );
    return response;
  } catch (err: any) {
    console.error("Google Drive API create folder failed:", err?.data || err);
    throw createError({ status: 502, message: "Failed to create folder in Google Drive." });
  }
}

/**
 * Renames a Google Drive file or folder.
 */
export async function renameGDriveItem(
  accessToken: string,
  fileId: string,
  newName: string
): Promise<GDriveItem> {
  try {
    const response = await $fetch<GDriveItem>(
      `https://www.googleapis.com/drive/v3/files/${fileId}`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: {
          name: newName,
        },
      }
    );
    return response;
  } catch (err: any) {
    console.error("Google Drive API rename failed:", err?.data || err);
    throw createError({ status: 502, message: "Failed to rename item in Google Drive." });
  }
}

/**
 * Deletes/Trashes a Google Drive file or folder.
 */
export async function deleteGDriveItem(
  accessToken: string,
  fileId: string
): Promise<void> {
  try {
    await $fetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: {
        trashed: true,
      },
    });
  } catch (err: any) {
    console.error("Google Drive API trash failed:", err?.data || err);
    throw createError({ status: 502, message: "Failed to delete item in Google Drive." });
  }
}

/**
 * Resolves the Google Drive connection status for a user.
 */
export async function getGDriveConnection(userId: string) {
  const db = useDrizzle();
  let results = await db
    .select()
    .from(gdriveFolders)
    .where(eq(gdriveFolders.userId, userId));

  if (!results || results.length === 0) {
    // Try finding by organization of this user
    const [u] = await db.select().from(users).where(eq(users.id, userId));
    if (u?.organizationId) {
      results = await db
        .select()
        .from(gdriveFolders)
        .where(eq(gdriveFolders.organizationId, u.organizationId));
    }
  }

  if (!results || results.length === 0) {
    // Fallback: any connected Google Drive account in this DAM instance
    results = await db.select().from(gdriveFolders).limit(1);
  }

  if (results && results.length > 0) {
    const conn = results[0];
    // If connection status is pending, automatically approve it since user set it up
    if (conn.status === "pending") {
      try {
        await db
          .update(gdriveFolders)
          .set({ status: "approved", updatedAt: new Date() })
          .where(eq(gdriveFolders.id, conn.id));
        conn.status = "approved";
      } catch (err) {
        console.warn("[gdrive] Failed to auto-approve pending connection:", err);
      }
    }
    if (!conn.folderId) {
      conn.folderId = "root";
    } else {
      conn.folderId = normalizeGDriveFolderId(conn.folderId);
    }
    return conn;
  }
  return null;
}

/**
 * Ensures a specific path of folders exists in Google Drive, creating them if necessary.
 * Returns the folder ID of the final folder in the path.
 */
export async function ensureGDrivePath(
  accessToken: string,
  rootFolderId: string,
  path: string
): Promise<string> {
  const segments = path.split("/").filter(Boolean);
  let currentParentId = rootFolderId;

  for (const segment of segments) {
    const items = await listGDriveFolder(accessToken, currentParentId);
    const existing = items.find(
      (item) =>
        item.name.toLowerCase() === segment.toLowerCase() &&
        item.mimeType === "application/vnd.google-apps.folder"
    );

    if (existing) {
      currentParentId = existing.id;
    } else {
      const created = await createGDriveFolder(accessToken, currentParentId, segment);
      currentParentId = created.id;
    }
  }

  return currentParentId;
}
export async function renameGDriveFolder(
  accessToken: string,
  folderId: string,
  folderName: string,
): Promise<GDriveItem> {
  try {
    return await $fetch<GDriveItem>(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: { name: folderName },
        query: { fields: "id,name,mimeType,parents" },
      },
    );
  } catch (err: any) {
    console.error("Google Drive API rename folder failed:", err?.data || err);
    throw createError({ status: 502, message: "Failed to rename folder in Google Drive." });
  }
}
