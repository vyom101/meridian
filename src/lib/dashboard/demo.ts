import { demoApplications, demoCompanies, demoContacts, demoJobs, demoOutreach, demoUsers } from "../../db/seed/fixtures";
import { buildDashboardSnapshot } from "./read-model";
import type { DashboardRole, DashboardSnapshot } from "./types";

/** Public, fictional preview. This module has no database or provider dependencies. */
export function demoSnapshot(role: DashboardRole): DashboardSnapshot {
  const user = demoUsers.find((row) => row.role === (role === "company" ? "company_rep" : role))!;
  return buildDashboardSnapshot(role, "demo", { id: user.id, fullName: user.fullName, collegeName: user.collegeName, companyId: role === "company" ? demoCompanies[0].id : null }, {
    users: demoUsers, companies: demoCompanies, contacts: demoContacts, jobs: demoJobs, applications: demoApplications, outreach: demoOutreach,
  });
}
