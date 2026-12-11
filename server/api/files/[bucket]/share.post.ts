import { shareFiles } from "~~/server/utils/db";
import { requireFileDepartmentAccess, verifyBucket } from "~~/server/utils/permission";
import { sendShareInvitationEmails } from "~~/server/utils/mailer";
import { useDrizzle } from "~~/server/utils/drizzle";
import { files as filesTable } from "~~/server/database/schema";
import { and, eq, inArray } from "drizzle-orm";

export default defineEventHandler(async (event) => {
  const { bucket, user } = await verifyBucket(event, "canShare");
  const { files, members } = await readBody(event);
  if (!Array.isArray(files) || !files.length) {
    throw createError({ status: 400, message: "Invalid file selection." });
  }
  if (!Array.isArray(members) || !members.length) {
    throw createError({ status: 400, message: "No email recipients provided to share with." });
  }
  const orgId = (user as any).organizationId || "org_default";
  const fileIds = files.map((f: any) => f?.id).filter(Boolean);
  if (fileIds.length !== files.length) {
    throw createError({ status: 400, message: "Each file entry must include a valid file ID." });
  }

  const ownedFiles = await useDrizzle()
    .select({
      id: filesTable.id,
      name: filesTable.name,
      type: filesTable.type,
      contentType: filesTable.contentType,
      size: filesTable.size,
    })
    .from(filesTable)
    .where(and(inArray(filesTable.id, fileIds), eq(filesTable.organizationId, orgId)));

  if (ownedFiles.length !== new Set(fileIds).size) {
    throw createError({ status: 404, message: "One or more files were not found in your organization." });
  }

  for (const fileId of fileIds) await requireFileDepartmentAccess(user, fileId);

  const response = await shareFiles(bucket.name, files, members, user);
  const enrichedFiles = ownedFiles as any;

  // Trigger share invitation emails to recipients (with SMTP dispatch for cogculture.agency)
  await sendShareInvitationEmails({
    sender: user as any,
    files: enrichedFiles,
    recipients: members,
    req: event.node.req,
  });

  return {
    status: "success",
    message: `Successfully shared ${files.length} resource(s) with ${members.length} team member(s). Invitation emails sent.`,
  };
});
