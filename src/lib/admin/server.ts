import "server-only";
import { getDb } from "../../db/client";
import { readAuthConfig } from "../auth/config";
import { readCurrentAccount } from "../auth/server";
import { createAdminInvitationHandlers } from "./http";
import { createInvitationAdminStore, isAdminEmail } from "./invitations";

export const adminInvitationHandlers = createAdminInvitationHandlers({
  readAccount: readCurrentAccount,
  store: () => createInvitationAdminStore(getDb()),
  appUrl: () => readAuthConfig().appUrl,
});

/** For pages: the signed-in account, and whether it may manage invitations. */
export async function readAdminAccount() {
  let account = null;
  try { account = await readCurrentAccount(); } catch { /* An unreadable session is treated as signed out. */ }
  return { account, admin: !!account && isAdminEmail(account.email) };
}
