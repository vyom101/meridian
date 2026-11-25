import type { DriveEligibility } from "./eligibility";
import type { DriveStatus } from "./schemas";
import type { OutreachStage } from "../dashboard/types";

export type CampusDrive = {
  id: string; jobId: string; companyId: string; companyName: string; companyDomain: string | null; collegeName: string;
  title: string; description: string; location: string | null; workPolicy: "remote" | "hybrid" | "onsite" | null;
  status: DriveStatus; descriptionOrigin: "published" | "provided"; sourceUrl: string | null; sourceNote: string;
  applicationUrl: string | null; applicationInstructions: string; scheduledAt: string | null; applicationDeadline: string | null;
  timeZone: string; minCgpa: number | null; graduationYears: number[]; eligibilityNotes: string; revision: number; updatedAt: string;
  eligibility: DriveEligibility | null; application: { id: string; stage: string | null } | null;
  /** Created by a company representative as a request; the college's placement team opens or declines it. */
  requestedByCompany?: boolean;
};
export type CampusRelationship = {
  id: string; collegeName: string; companyId: string; companyName: string; primaryContactId: string | null;
  stage: OutreachStage; notes: string; updatedAt: string | null;
};
export type CampusWorkspace = {
  role: "student" | "tpo" | "company"; collegeName: string; drives: CampusDrive[]; outreach: CampusRelationship[];
  companies: { id: string; name: string; domain: string | null }[];
  contacts: { id: string; companyId: string; fullName: string; jobTitle: string; email: string | null; linkedinUrl: string }[];
  /** Company workspaces only: colleges using Placement that can be asked for a drive. */
  colleges?: { name: string; hasPlacementTeam: boolean }[];
};
