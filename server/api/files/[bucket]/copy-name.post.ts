import { ensureFile } from "~~/server/utils/db";
import { requireFileDepartmentAccess, verifyBucket } from "~~/server/utils/permission";
import { namingPlace, siblingNames, uniqueName } from "~~/server/utils/moveNaming";
import { namingExample, renameForLocation } from "~~/shared/utils/hierarchy-naming";

/** Suggests a name for a copy that follows the data set's naming rule; null outside a data set. */
export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canUpload");
  const orgId = (user as any).organizationId || "org_default";
  const { fileId } = await readBody<{ fileId?: string }>(event);
  if (!fileId) throw createError({ status: 400, message: "File ID is required." });
  const file = await ensureFile(bucket.name, fileId, orgId);
  await requireFileDepartmentAccess(user, file.id);
  const place = file.type === "folder" ? null : await namingPlace(orgId, file.parentId, (file as any).hierarchyDatasetId);
  if (!place) return { suggestedName: null, example: null, enforce: false };
  const taken = await siblingNames(orgId, bucket.name, String(file.parentId), []);
  const suggestedName = uniqueName((suffix) => renameForLocation({ fileName: file.name, from: place, to: place, suffix: `-copy${suffix}` }), taken);
  return { suggestedName, example: namingExample(place.context, place.rule), enforce: place.enforce };
});
