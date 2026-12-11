import { eq } from "drizzle-orm";
import { deptInvites } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { getUser } from "~~/server/utils/db";
import { redeemInviteRecord } from "~~/server/utils/inviteAutoAccept";

export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, "token");
  if (!token) {
    throw createError({ statusCode: 400, message: "Token is required." });
  }

  const { user } = await requireUserSession(event);
  const db = useDrizzle();

  // Find invitation
  const [invite] = await db
    .select()
    .from(deptInvites)
    .where(eq(deptInvites.token, token));

  if (!invite) {
    throw createError({ statusCode: 404, message: "Invitation not found." });
  }

  if (invite.status === "accepted") {
    throw createError({ statusCode: 400, message: "This invitation has already been accepted." });
  }

  if (invite.status !== "pending") {
    throw createError({ statusCode: 400, message: "This invitation is no longer valid." });
  }

  const expiresAtMs = new Date(invite.expiresAt).getTime();
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
    await db
      .update(deptInvites)
      .set({ status: "expired" })
      .where(eq(deptInvites.id, invite.id));
    throw createError({ statusCode: 410, message: "Invitation link has expired." });
  }

  const currentUserRecord = await getUser(user.id);
  const authenticatedEmail = String(currentUserRecord?.email || user.email || "")
    .trim()
    .toLowerCase();
  const invitedEmail = String(invite.email || "")
    .trim()
    .toLowerCase();

  if (!authenticatedEmail || !invitedEmail || authenticatedEmail !== invitedEmail) {
    throw createError({
      statusCode: 403,
      message: `This invitation was sent to ${invite.email}. Please sign in with that email address to accept it.`,
    });
  }

  const updatedUser = await redeemInviteRecord(invite, {
    id: user.id,
    email: authenticatedEmail,
  });

  if (updatedUser) {
    await setUserSession(event, { user: updatedUser });
  }

  return { success: true };
});
