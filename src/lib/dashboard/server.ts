import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "../../db/client";
import { requireWorkspaceSession, readCurrentAccount } from "../auth/server";
import { demoSnapshot } from "./demo";
import { buildDashboardDigest } from "./digest";
import { DashboardError } from "./read-model";
import { DASHBOARD_SESSION_COOKIE, verifyDashboardSession, type DashboardSession } from "./session";
import { createDashboardStore } from "./store";
import type { DashboardRole, DashboardSnapshot } from "./types";

export function developmentPreviewEnabled() {
  return process.env.NODE_ENV !== "production" && process.env.DASHBOARD_DEMO_ENABLED === "true";
}

/** The fixture path is an explicit development choice, never the normal account flow. */
export async function loadDashboardSession(role: DashboardRole, session: DashboardSession | null): Promise<DashboardSnapshot> {
  if (!session) {
    if (developmentPreviewEnabled()) {
      const base = demoSnapshot(role);
      // Fictional sample preferences so the preview shows set-aside roles and morning matches.
      const snapshot = role === "student" ? { ...base, preferences: { locations: ["Bengaluru", "Mumbai"], workPolicies: ["remote", "hybrid"] as ("remote" | "hybrid")[], roles: ["Frontend"], avoidKeywords: ["sales"], avoidCompanies: [] } } : base;
      return { ...snapshot, digest: buildDashboardDigest(snapshot) };
    }
    throw new DashboardError("SIGN_IN_REQUIRED", "Sign in to open your placement workspace.", 401);
  }
  try { return await createDashboardStore(getDb()).load(session, role); }
  catch (error) {
    if (error instanceof DashboardError) throw error;
    throw new DashboardError("DASHBOARD_UNAVAILABLE", "The dashboard could not load saved records. Check the database connection and retry.", 503);
  }
}

export async function loadDashboard(role: DashboardRole): Promise<DashboardSnapshot> {
  const token = (await cookies()).get(DASHBOARD_SESSION_COOKIE)?.value;
  const session = await verifyDashboardSession(token);
  if (!session) return loadDashboardSession(role, null);
  try {
    const account = await requireWorkspaceSession();
    if (!account.profileComplete) throw new DashboardError("PROFILE_REQUIRED", "Complete your profile before opening your workspace.", 409);
    return loadDashboardSession(role, { userId: account.userId, ...(account.companyId ? { companyId: account.companyId } : {}) });
  } catch (error) {
    if (error instanceof DashboardError) throw error;
    throw new DashboardError("DASHBOARD_UNAVAILABLE", "Your saved workspace could not be loaded. Check the database connection and retry.", 503);
  }
}

/** Page redirects are kept out of API loaders so API callers receive ordinary errors. */
export async function loadDashboardPage(role: DashboardRole): Promise<DashboardSnapshot> {
  try { return await loadDashboard(role); }
  catch (error) {
    if (error instanceof DashboardError) {
      if (error.status === 401) redirect("/signin");
      if (error.code === "PROFILE_REQUIRED") redirect("/onboarding");
      if (error.status === 403) {
        const account = await readCurrentAccount();
        if (account && account.role !== role) redirect("/dashboard/" + account.role);
      }
    }
    throw error;
  }
}
