import type { NewApplication, NewCollegeCompanyOutreach, NewCompany, NewContact, NewJob, NewUser } from "../../db/schema";
import type { DashboardRole, DashboardMode, DashboardSnapshot, DashboardStudent } from "./types";
import type { RepositorySummary } from "../github/summary";

export class DashboardError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 400) { super(message); }
}

export type DashboardViewer = DashboardSnapshot["viewer"];
export const submittedApplicationStages = ["applied", "oa_received", "interview_scheduled", "offer_received", "rejected"] as const;
const submittedStages = new Set<string>(submittedApplicationStages);
export type DashboardRecords = {
  users: (Omit<NewUser,"githubCachedReposJson">&{githubCachedReposJson?:RepositorySummary[]|null})[]; companies: NewCompany[]; contacts: NewContact[]; jobs: NewJob[];
  applications: NewApplication[]; outreach: NewCollegeCompanyOutreach[];
  notifications?: { id: string; notification: string; createdAt: Date | string | null }[];
};

function iso(value: Date | string | null | undefined) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

const stageText = (value: string | null | undefined) => value?.replaceAll("_", " ") ?? "status unavailable";

/** Defense-in-depth projection shared by fixture and already-scoped SQL readers. */
export function buildDashboardSnapshot(role: DashboardRole, mode: DashboardMode, viewer: DashboardViewer, records: DashboardRecords): DashboardSnapshot {
  const companies = records.companies.map((company) => ({ id: company.id, name: company.name, domain: company.domain ?? null, headcountRange: company.headcountRange ?? null, hqLocation: company.hqLocation ?? null, workPolicy: company.workPolicy ?? null, industryTags: company.industryTags ?? [] }));
  const companyById = new Map(companies.map((company) => [company.id, company]));
  const jobs = records.jobs.filter((job) => role !== "company" || job.companyId === viewer.companyId).map((job) => ({
    id: job.id, title: job.title, companyId: job.companyId ?? null, companyName: companyById.get(job.companyId ?? "")?.name ?? "Company unavailable", domain: companyById.get(job.companyId ?? "")?.domain ?? null,
    location: job.location ?? null, workPolicy: job.workPolicy ?? null, channel: job.channel ?? null, keywords: job.extractedAtsKeywords ?? [], description: job.jdRawText,
  }));
  const jobById = new Map(jobs.map((job) => [job.id, job]));
  const candidateIds = new Set(records.applications.filter((application) => jobById.has(application.jobId ?? "") && (role !== "company" || submittedStages.has(application.stage ?? ""))).map((application) => application.studentId));
  const scopedUsers = records.users.filter((user) => user.role === "student" && (role === "student" ? user.id === viewer.id : role === "tpo" ? user.collegeName === viewer.collegeName : candidateIds.has(user.id)));
  const studentById = new Map(scopedUsers.map((student) => [student.id!, student]));
  const students: DashboardStudent[] = scopedUsers.map((student) => {
    const profile = student.staticProfileJson;
    return {
      id: student.id!, fullName: student.fullName, collegeName: student.collegeName, graduationYear: student.graduationYear ?? null, cgpa: student.cgpa == null ? null : Number(student.cgpa),
      skills: profile?.skills ?? [], githubUsername: student.githubUsername ?? null,
      projects: (student.githubCachedReposJson ?? []).map((project) => ({ name: project.name, url: project.html_url, description: project.description || project.readme_summary, technologies: [...new Set([...project.languages, ...project.dependency_frameworks])], commits: project.commit_count })),
      education: role === "student" ? (profile?.education ?? []).map((row) => ({ institution: row.institution, degree: row.degree, graduationYear: row.graduation_year })) : [],
      experience: role === "student" ? (profile?.past_experience ?? []).map((row) => ({ company: row.company, title: row.title, bullets: row.bullets })) : [],
      certificates: role === "student" ? (profile?.certificates ?? []).map((row) => ({ name: row.name, issuer: row.issuer })) : [],
    };
  });
  const applications = records.applications.filter((application) => studentById.has(application.studentId ?? "") && (role !== "company" || (jobById.has(application.jobId ?? "") && submittedStages.has(application.stage ?? "")))).map((application) => {
    const job = jobById.get(application.jobId ?? "");
    const student = studentById.get(application.studentId ?? "")!;
    return {
      id: application.id, studentId: application.studentId ?? null, studentName: student.fullName, collegeName: student.collegeName,
      jobId: application.jobId ?? null, jobTitle: job?.title ?? "Role unavailable", companyId: job?.companyId ?? null, companyName: job?.companyName ?? "Company unavailable",
      channel: job?.channel ?? null, appliedVia: application.appliedVia ?? null, stage: application.stage ?? null, location: job?.location ?? null, workPolicy: job?.workPolicy ?? null,
      updatedAt: iso(application.updatedAt), reason: role === "student" ? application.lastStageUpdateReason ?? null : null, cv: role === "student" ? application.tailoredCvJson ?? null : null,
    };
  });
  const contacts = records.contacts.map((contact) => ({ id: contact.id, companyId: contact.companyId ?? null, companyName: companyById.get(contact.companyId ?? "")?.name ?? "Company unavailable", fullName: contact.fullName, jobTitle: contact.jobTitle, seniorityLevel: contact.seniorityLevel ?? null, email: contact.email ?? null, linkedinUrl: contact.linkedinUrl, location: contact.location ?? null, isAlumni: contact.isAlumni ?? false, alumniCollegeName: contact.alumniCollegeName ?? null }));
  const contactById = new Map(contacts.map((contact) => [contact.id, contact]));
  const outreach = records.outreach.filter((row) => role === "tpo" ? row.collegeName === viewer.collegeName : role === "company" ? row.companyId === viewer.companyId : false).map((row) => ({
    id: row.id, collegeName: row.collegeName, companyId: row.companyId ?? null, companyName: companyById.get(row.companyId ?? "")?.name ?? "Company unavailable", contactName: contactById.get(row.primaryContactId ?? "")?.fullName ?? null,
    tpoName: records.users.find((user) => user.role === "tpo" && user.collegeName === row.collegeName)?.fullName ?? null, stage: row.tpoStage ?? null, notes: row.notes ?? null,
  }));
  const activity = [
    ...(records.notifications ?? []).map((notification) => ({ id: notification.id, title: "Inbox tracker update", detail: notification.notification, createdAt: iso(notification.createdAt), isAgent: true })),
    ...applications.map((application) => ({ id: application.id, title: `${application.companyName}: ${stageText(application.stage)}`, detail: application.reason ?? `${application.studentName} · ${application.jobTitle}`, createdAt: application.updatedAt, isAgent: false })),
  ].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  return structuredClone({ role, mode, viewer, applications, jobs, students, companies, contacts, outreach, activity });
}
