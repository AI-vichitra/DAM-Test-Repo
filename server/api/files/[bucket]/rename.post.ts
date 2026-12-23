import { ensureFile, renameItem } from "~~/server/utils/db";
import { requireFileDepartmentAccess, verifyBucket } from "~~/server/utils/permission";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

const isValidItemName = (value: string) => {
  return (
    !!value &&
    value.length <= 255 &&
    value !== "." &&
    value !== ".." &&
    !/[<>:"/\\|?*\u0000-\u001F]/.test(value) &&
    !/[. ]$/.test(value) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(value)
  );
};

export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canRename");
  const body = await readBody<{ file: { id: string }; name: string }>(event);

  if (!body.file?.id || !body.name) {
    throw createError({ status: 400, message: "File ID and new name are required." });
  }

  const name = body.name.trim();
  if (!isValidItemName(name)) {
    throw createError({
      status: 400,
      message: "Enter a valid name without reserved characters or trailing spaces.",
    });
  }

  const orgId = (user as any).organizationId || "org_default";
  const file = await ensureFile(bucket.name, body.file.id, orgId);
  await requireFileDepartmentAccess(user, file.id);

  await renameItem(bucket.name, body.file.id, name, orgId);
  const renamedFile = await ensureFile(bucket.name, body.file.id, orgId);
  await logOrganizationEvent({ organizationId: orgId, actorUserId: user.id, action: "asset_rename", resourceType: file.type, resourceId: file.id, resourceName: name, details: { oldName: file.name } });
  return { status: "success", file: renamedFile };
});
