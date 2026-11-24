import type { ApplicationStage, DashboardApplication, DashboardStudent } from "./types";

const DAY = 86_400_000;
/** How far an application has got; a rejection is an outcome, not a step forward. */
const progress: Record<Exclude<ApplicationStage, "rejected">, number> = { saved: 0, applied: 1, oa_received: 2, interview_scheduled: 3, offer_received: 4 };
const active = new Set<ApplicationStage>(["applied", "oa_received", "interview_scheduled"]);

/**
 * offer: has an offer. active: moving recently. quiet: active applications but no update for
 * 14+ days. saved_only: has only saved roles. none: no applications yet. not_selected: every
 * application ended in a rejection.
 */
export type CohortStatus = "offer" | "active" | "quiet" | "saved_only" | "none" | "not_selected";
export const cohortStatusLabels: Record<CohortStatus, string> = {
  offer: "Offer received", active: "Active", quiet: "No update in 14+ days", saved_only: "Only saved roles", none: "No applications yet", not_selected: "Not selected so far",
};
/** Statuses where a placement officer's check-in is most likely to help. */
export const needsNudge = (status: CohortStatus) => status === "none" || status === "quiet" || status === "saved_only" || status === "not_selected";

export type CohortRow = {
  id: string; fullName: string; graduationYear: number | null; cgpa: number | null;
  skills: string[]; projects: number;
  /** Submitted applications; roles the student only saved are counted separately. */
  applications: number; saved: number; furthestStage: ApplicationStage | null; offers: number; interviews: number;
  lastActivity: string | null; status: CohortStatus;
};

export function buildCohortRoster(students: DashboardStudent[], applications: DashboardApplication[], now = new Date()): CohortRow[] {
  const byStudent = new Map<string, DashboardApplication[]>();
  for (const row of applications) {
    if (!row.studentId) continue;
    const list = byStudent.get(row.studentId) ?? [];
    list.push(row);
    byStudent.set(row.studentId, list);
  }
  return students.map((student) => {
    const own = byStudent.get(student.id) ?? [];
    let furthest: Exclude<ApplicationStage, "rejected"> | null = null, last: number | null = null, lastActive: number | null = null;
    for (const row of own) {
      if (row.stage && row.stage !== "rejected" && (furthest === null || progress[row.stage] > progress[furthest])) furthest = row.stage;
      const time = row.updatedAt ? Date.parse(row.updatedAt) : NaN;
      if (Number.isFinite(time)) {
        last = last === null ? time : Math.max(last, time);
        if (row.stage && active.has(row.stage)) lastActive = lastActive === null ? time : Math.max(lastActive, time);
      }
    }
    const offers = own.filter((row) => row.stage === "offer_received").length;
    const interviews = own.filter((row) => row.stage === "interview_scheduled").length;
    const hasActive = own.some((row) => row.stage && active.has(row.stage));
    const status: CohortStatus = offers ? "offer"
      : !own.length ? "none"
      // Only a recorded date can show a student has gone quiet; missing dates are not evidence.
      : hasActive ? (lastActive !== null && now.getTime() - lastActive >= 14 * DAY ? "quiet" : "active")
      : own.every((row) => row.stage === "rejected") ? "not_selected"
      : own.every((row) => row.stage === "saved" || row.stage === "rejected" || row.stage === null) ? "saved_only"
      : "active";
    return {
      id: student.id, fullName: student.fullName, graduationYear: student.graduationYear, cgpa: student.cgpa,
      skills: student.skills, projects: student.projects.length,
      applications: own.filter((row) => row.stage && row.stage !== "saved").length, saved: own.filter((row) => !row.stage || row.stage === "saved").length, furthestStage: furthest ?? (own.some((row) => row.stage === "rejected") ? "rejected" : null), offers, interviews,
      lastActivity: last === null ? null : new Date(last).toISOString(), status,
    };
  });
}

export type CohortSort = "name" | "cgpa" | "applications" | "activity";
export function sortCohort(rows: CohortRow[], sort: CohortSort): CohortRow[] {
  const byName = (a: CohortRow, b: CohortRow) => a.fullName.localeCompare(b.fullName);
  const compare: Record<CohortSort, (a: CohortRow, b: CohortRow) => number> = {
    name: byName,
    cgpa: (a, b) => (b.cgpa ?? -1) - (a.cgpa ?? -1) || byName(a, b),
    applications: (a, b) => b.applications - a.applications || byName(a, b),
    // Longest-quiet first: those are the students to check on.
    activity: (a, b) => (a.lastActivity ? Date.parse(a.lastActivity) : 0) - (b.lastActivity ? Date.parse(b.lastActivity) : 0) || byName(a, b),
  };
  return [...rows].sort(compare[sort]);
}

const stageNames: Record<ApplicationStage, string> = { saved: "Saved", applied: "Applied", oa_received: "Assessment", interview_scheduled: "Interview", offer_received: "Offer", rejected: "Not selected" };

/** A spreadsheet-safe CSV: quoted fields, and cells that start like a formula are neutralised. */
export function cohortCsv(rows: CohortRow[]): string {
  const cell = (value: string | number | null) => {
    let text = value === null ? "" : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  const header = ["Student", "Graduation year", "CGPA", "Applications", "Saved roles", "Furthest stage", "Interviews", "Offers", "Last activity", "Status", "Skills"];
  const lines = rows.map((row) => [row.fullName, row.graduationYear, row.cgpa === null ? null : row.cgpa.toFixed(2), row.applications, row.saved, row.furthestStage ? stageNames[row.furthestStage] : null, row.interviews, row.offers, row.lastActivity ? row.lastActivity.slice(0, 10) : null, cohortStatusLabels[row.status], row.skills.join("; ")].map(cell).join(","));
  return [header.map(cell).join(","), ...lines].join("\r\n") + "\r\n";
}
