import type { TailoredCv } from "../../db/schema/profile-types";
import type { JobMatch } from "../matching/types";
import type { CampusProposal } from "../campus/proposals";

export type DashboardRole = "student" | "tpo" | "company";
export type DashboardMode = "demo" | "live";
export type ApplicationStage = "saved" | "applied" | "oa_received" | "interview_scheduled" | "offer_received" | "rejected";
export type OutreachStage = "lead_discovered_in_datalake" | "contacted" | "jd_shared" | "dates_finalized" | "drive_completed";
export type DashboardProject = { name: string; url: string; description: string; technologies: string[]; commits: number };
export type DashboardStudent = {
  id: string; fullName: string; collegeName: string; graduationYear: number | null; cgpa: number | null;
  skills: string[]; githubUsername: string | null; projects: DashboardProject[];
  education: { institution: string; degree: string; graduationYear: number }[];
  experience: { company: string; title: string; bullets: string[] }[];
  certificates: { name: string; issuer: string }[];
};
export type DashboardJob = {
  id: string; title: string; companyId: string | null; companyName: string; domain: string | null;
  location: string | null; workPolicy: string | null; channel: "on_campus_tpo" | "direct_off_campus" | null;
  keywords: string[]; description: string;
  applyUrl?: string | null; sourceUrl?: string | null; source?: string | null; lastVerifiedAt?: string | null; isOpen?: boolean;
  match?: JobMatch;
  needsRecheck?: boolean;
  canMatchCandidates?: boolean;
};
export type DashboardApplication = {
  id: string; studentId: string | null; studentName: string; collegeName: string; jobId: string | null; jobTitle: string;
  companyId: string | null; companyName: string; channel: DashboardJob["channel"]; appliedVia: string | null;
  stage: ApplicationStage | null; location: string | null; workPolicy: string | null;
  updatedAt: string | null; reason: string | null; cv: TailoredCv | null;
};
export type DashboardCompany = { id: string; name: string; domain: string | null; headcountRange: string | null; hqLocation: string | null; workPolicy: string | null; industryTags: string[] };
export type DashboardContact = { id: string; companyId: string | null; companyName: string; fullName: string; jobTitle: string; seniorityLevel: string | null; email: string | null; linkedinUrl: string; location: string | null; isAlumni: boolean; alumniCollegeName: string | null };
export type DashboardOutreach = { id: string; collegeName: string; companyId: string | null; companyName: string; contactName: string | null; tpoName: string | null; stage: OutreachStage | null; notes: string | null };
export type DashboardActivity = { id: string; title: string; detail: string; createdAt: string | null; isAgent: boolean };
export type DashboardSnapshot = {
  role: DashboardRole; mode: DashboardMode;
  revision?: string;
  /** isAdmin: the signed-in email is listed in ADMIN_EMAILS (may invite placement officers and companies). */
  viewer: { id: string; fullName: string; collegeName: string; companyId: string | null; isAdmin?: boolean };
  applications: DashboardApplication[]; jobs: DashboardJob[]; students: DashboardStudent[];
  /** Proactive brief derived from these authorized records. */
  digest?: import("./digest").DashboardDigest;
  /** A student's own saved preferences and dealbreakers (student dashboards only). */
  preferences?: import("../preferences/schema").CareerPreferences;
  companies: DashboardCompany[]; contacts: DashboardContact[]; outreach: DashboardOutreach[]; activity: DashboardActivity[];
};
export type DashboardCommandItem = {
  id: string; title: string; subtitle: string; detail: string; badge?: string; href?: string;
  recordKind?: "job" | "contact" | "alumni" | "company"; matchStatus?: "exact" | "needs_review";
  sources?: { url: string; title: string; quote?: string }[];
};
export type DashboardCommandResult = {
  kind: "summary" | "applications" | "opportunities" | "contacts" | "candidates" | "outreach" | "cv" | "discovery" | "help" | "preferences";
  title: string; message: string; mode: DashboardMode; items: DashboardCommandItem[]; resume?: TailoredCv; proposal?: CampusProposal;
  cvDraft?: {reused:boolean;generatedAt:string;sourceOnly?:boolean};
  /** Present when a follow-up was rewritten into a standalone request. */
  followUp?: { interpretedAs: string };
};
export type DashboardStreamEvent = { type: "status"; message: string; found?: Array<{ name: string; title: string; company: string; href: string }> } | { type: "result"; result: DashboardCommandResult } | { type: "error"; message: string; code?: string } | { type: "done" };
