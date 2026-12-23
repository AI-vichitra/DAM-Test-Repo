import { shareFiles } from "~~/server/utils/db";
import { requireFileDepartmentAccess, verifyBucket } from "~~/server/utils/permission";
import { sendShareInvitationEmails } from "~~/server/utils/mailer";
import { useDrizzle } from "~~/server/utils/drizzle";
import { files as filesTable } from "~~/server/database/schema";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { authorizeDatasetScope } from "~~/server/utils/hierarchyDataset";
import { getUserByEmail } from "~~/server/utils/db";

export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canShare");
  const { files, members, datasetId } = await readBody(event);
  if (!Array.isArray(files) || !files.length) {
    throw createError({ status: 400, message: "Invalid file selection." });
  }
  if (!Array.isArray(members) || !members.length) {
    throw createError({ status: 400, message: "No email recipients provided to share with." });
  }
  const orgId = (user as any).organizationId || "org_default";
  const authorizedDatasetId = await authorizeDatasetScope(orgId, datasetId, (user as any).role || "");
  const fileIds = files.map((f: any) => f?.id).filter(Boolean);
  if (fileIds.length !== files.length || new Set(fileIds).size !== fileIds.length) {
    throw createError({ status: 400, message: "Each file entry must include a valid file ID." });
  }

  const normalizedMembers = members.map((member: any) => ({
    email: typeof member?.email === "string" ? member.email.trim().toLowerCase() : "",
    role: member?.role || "viewer",
  }));
  if (normalizedMembers.some((member: any) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(member.email) || !["viewer", "editor"].includes(member.role))) {
    throw createError({ status: 400, message: "Recipients need a valid email and a supported sharing role." });
  }
  if (new Set(normalizedMembers.map((member: any) => member.email)).size !== normalizedMembers.length) {
    throw createError({ status: 400, message: "Duplicate recipients are not allowed." });
  }
  for (const member of normalizedMembers) {
    const recipient = await getUserByEmail(member.email);
    if (recipient && recipient.organizationId !== orgId) {
      throw createError({ status: 403, message: `A recipient (${member.email}) belongs to a different organization.` });
    }
    if (recipient && recipient.approvalStatus !== "active") {
      throw createError({ status: 403, message: `A recipient (${member.email}) is not an active organization member.` });
    }
  }

  const ownedFiles = await useDrizzle()
    .select({
      id: filesTable.id,
      name: filesTable.name,
      type: filesTable.type,
      contentType: filesTable.contentType,
      size: filesTable.size,
      hierarchyDatasetId: filesTable.hierarchyDatasetId,
    })
    .from(filesTable)
    .where(and(inArray(filesTable.id, fileIds), eq(filesTable.organizationId, orgId), isNull(filesTable.deletedAt)));

  if (ownedFiles.length !== new Set(fileIds).size) {
    throw createError({ status: 404, message: "One or more files were not found in your organization." });
  }
  if (authorizedDatasetId && ownedFiles.some((file) => file.hierarchyDatasetId !== authorizedDatasetId)) {
    throw createError({ status: 403, message: "Every selected item must belong to the selected dataset." });
  }

  for (const fileId of fileIds) await requireFileDepartmentAccess(user, fileId);

  await shareFiles(bucket.name, ownedFiles as any, normalizedMembers, user);
  const enrichedFiles = ownedFiles as any;

  // Trigger share invitation emails to recipients (with SMTP dispatch for cogculture.agency)
  await sendShareInvitationEmails({
    sender: user as any,
    files: enrichedFiles,
    recipients: normalizedMembers,
    req: event.node.req,
  });

  return {
    status: "success",
    message: `Successfully shared ${files.length} resource(s) with ${normalizedMembers.length} team member(s). Invitation emails sent.`,
  };
});
