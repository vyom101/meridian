import type { ApplicationStage, DashboardApplication, DashboardMode, DashboardStudent, OutreachStage } from "./types";

export const stageLabels: Record<ApplicationStage, string> = { saved: "Saved", applied: "Applied", oa_received: "Assessment", interview_scheduled: "Interview", offer_received: "Offer", rejected: "Not selected" };
export const outreachLabels: Record<OutreachStage, string> = { lead_discovered_in_datalake: "New connection", contacted: "Contacted", jd_shared: "Role shared", dates_finalized: "Dates agreed", drive_completed: "Drive completed" };
export const stageOrder = Object.keys(stageLabels) as ApplicationStage[];
export function applicationCounts(rows: DashboardApplication[]) {
  const count = (stage: ApplicationStage) => rows.filter((row) => row.stage === stage).length;
  return { total: rows.length, saved: count("saved"), active: count("applied") + count("oa_received") + count("interview_scheduled"), assessments: count("oa_received"), interviews: count("interview_scheduled"), offers: count("offer_received"), rejected: count("rejected") };
}
export function stageDistribution(rows: DashboardApplication[]) {
  return stageOrder.map((stage) => ({ stage, label: stageLabels[stage], count: rows.filter((row) => row.stage === stage).length }));
}
function matches(query: string, value: string) {
  return query.trim().toLowerCase().split(/\s+/).every((term) => value.toLowerCase().includes(term));
}
export function filterApplications(rows: DashboardApplication[], filters: { query: string; stage: ApplicationStage | "all"; channel: DashboardApplication["channel"] | "all" }) {
  return rows.filter((row) => (filters.stage === "all" || row.stage === filters.stage) && (filters.channel === "all" || row.channel === filters.channel) && matches(filters.query, `${row.studentName} ${row.jobTitle} ${row.companyName} ${row.collegeName} ${row.location ?? ""}`));
}
export function filterStudents(rows: DashboardStudent[], filters: { query: string; minCgpa: number; projectsOnly: boolean }) {
  return rows.filter((row) => (filters.minCgpa === 0 || (row.cgpa !== null && row.cgpa >= filters.minCgpa)) && (!filters.projectsOnly || row.projects.length > 0) && matches(filters.query, `${row.fullName} ${row.collegeName} ${row.skills.join(" ")} ${row.projects.flatMap((project) => project.technologies).join(" ")}`));
}
export function displayName(value: string, mode: DashboardMode) { return mode === "demo" ? value.replace(/\s*\(demo\)/gi, "").replace(/^DEMO:\s*/i, "") : value; }
export function initials(value: string) { return value.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase(); }
export function channelLabel(channel: DashboardApplication["channel"]) { return channel === "on_campus_tpo" ? "Campus" : channel === "direct_off_campus" ? "Direct" : "Channel not set"; }
export function readableDate(value: string | null) { return value ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }).format(new Date(value)) : null; }
