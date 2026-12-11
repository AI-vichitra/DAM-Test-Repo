import { requireFileViewAccess, verifyBucket } from "~~/server/utils/permission";
import { formatTrashTimestamp } from "~~/shared/utils/helper";
import { getFile } from "~~/server/utils/db";

export default defineEventHandler(async (event) => {
  const { user } = await verifyBucket(event, "canView");
  const orgId = (user as any).organizationId;
  if (!orgId) {
    throw createError({
      status: 403,
      message: "Organization membership required.",
    });
  }

  const params = getRouterParams(event);
  const query = getQuery(event);
  if (!params.path) {
    throw createError({
      status: 404,
      message: "Page not found",
    });
  }
  let deletedAt: Date | undefined;
  if (query.trashed) {
    deletedAt = new Date(query.trashed as string);
    if (Number.isNaN(deletedAt.getTime())) {
      throw createError({
        status: 400,
        message: "Invalid trashed date parameter.",
      });
    }
  }
  const fullPath = params.bucket + "/" + decodeURIComponent(params.path);
  const file = await getFile(params.bucket, fullPath, deletedAt, orgId);
  if (!file) {
    throw createError({
      status: 404,
      message: "Page not found",
    });
  }

  await requireFileViewAccess(user, file.id);

  if (file.type !== "folder") {
    let filePath = file.storagePath || fullPath;
    if (deletedAt) {
      const safeTime = formatTrashTimestamp(deletedAt);
      const safePath = `.trash/${params.bucket}/${safeTime}/${fullPath}`;
      filePath = (await localBlob().head(safePath))
        ? safePath
        : `.trash/${params.bucket}/${deletedAt.toISOString()}/${fullPath}`;
    }
    return await localBlob().serve(event, filePath);
  } else {
    throw createError({
      status: 404,
      message: "Not a File",
    });
  }
});
