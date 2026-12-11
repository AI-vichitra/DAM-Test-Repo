import { autoAcceptPendingInviteForUser } from "~~/server/utils/inviteAutoAccept";
import { getVerifiedUser } from "~~/server/utils/permission";

export default defineEventHandler(async (event) => {
  const user = await getVerifiedUser(event).catch(() => null);
  if (!user || !user.email) {
    return { accepted: false };
  }

  const updatedUser = await autoAcceptPendingInviteForUser({
    id: user.id,
    email: user.email,
  });

  if (!updatedUser) {
    return { accepted: false };
  }

  await setUserSession(event, { user: updatedUser });
  return { accepted: true, user: updatedUser };
});
