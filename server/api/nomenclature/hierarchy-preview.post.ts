import { getApprovedUser } from "~~/server/utils/permission";
import { checkHierarchyFileName } from "~~/server/utils/hierarchyNaming";

/** Checks a file name against the naming rule of its upload folder and suggests a compliant one. */
export default defineEventHandler(async (event) => {
  const user = await getApprovedUser(event);
  const organizationId = (user as any).organizationId || "org_default";
  const body = await readBody<{ parentId?: string; datasetId?: string | null; fileName?: string }>(event);
  const fileName = String(body.fileName || "").trim();
  if (!fileName || fileName.length > 255) throw createError({ status: 400, message: "A file name is required." });
  return checkHierarchyFileName(organizationId, body.parentId || "root", fileName, body.datasetId || null);
});
