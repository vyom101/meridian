import "server-only";
import { cookies } from "next/headers";
import { getDb } from "../../db/client";
import { DashboardError } from "../dashboard/read-model";
import { DASHBOARD_SESSION_COOKIE, verifyDashboardSession } from "../dashboard/session";
import { createAccountStore } from "./store";
import type { WorkspaceAccount } from "./types";

export { authConfiguration } from "./config";
export type { WorkspaceAccount } from "./types";

/** Account reads deliberately remain uncached so revocation takes effect immediately. */
export async function readCurrentAccount(): Promise<WorkspaceAccount | null> {
  const token = (await cookies()).get(DASHBOARD_SESSION_COOKIE)?.value;
  const session = await verifyDashboardSession(token);
  if (!session) return null;
  try { return await createAccountStore(getDb()).readAccount(session); }
  catch (error) {
    if (error instanceof DashboardError) throw error;
    throw new DashboardError("ACCOUNT_UNAVAILABLE", "Your account could not be loaded. Check the database connection and retry.", 503);
  }
}

export async function requireWorkspaceSession(): Promise<WorkspaceAccount> {
  const account = await readCurrentAccount();
  if (!account) throw new DashboardError("ACCOUNT_REQUIRED", "Sign in to open your workspace.", 401);
  return account;
}
